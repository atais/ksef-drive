// The app's session: a Google Drive connection plus a KSeF connection, and
// the bootstrap that gets from "signed out" to both being usable.
//
// This is the one place that knows both domains have to be brought up
// together: KSeF credentials live in the archive's .config folder, so Drive
// must be connected before KSeF can authenticate.

import {
  fetchGoogleUserInfo,
  isRejectedToken,
  requestGoogleAccessToken,
  type GoogleUser,
} from '../gdrive/googleAuth'
import { deleteFileByName, folderPath, readJsonFile, writeJsonFile, type DriveFile } from '../gdrive/driveApi'
import { pickFolder } from '../gdrive/folderPicker'
import { authenticateWithKsef, KsefAuthError, type KsefCredentials } from '../ksef/ksefAuth'
import { ensureArchiveRoot, ensureConfigFolder, ensureYearFolders } from './archive'
import { archiveSettings } from './archiveSettings.svelte'
import { categoriesStore } from './categoriesStore.svelte'
import { errorMessage } from './errors'
import { i18n } from './i18n.svelte'
import { invoicesDb } from './invoicesDbStore.svelte'

const GOOGLE_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID || 'YOUR_CLIENT_ID_HERE'
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive https://www.googleapis.com/auth/userinfo.profile https://www.googleapis.com/auth/userinfo.email'
const CREDENTIALS_FILENAME = 'ksef_credentials.json'
const STORAGE_KEY = 'gdrive_session'
const ARCHIVE_FOLDER_KEY = 'ksef-drive-archive-folder'

export type { GoogleUser }

// Everything a Drive write needs, narrowed once so call sites are free of
// null-checks on ids that are always present while a page is mounted.
export interface DriveContext {
  accessToken: string
  rootFolderId: string
  configFolderId: string
}

// Kept in sessionStorage: gone when the tab closes, and never holding KSeF
// credentials (they are read from Drive on every restore).
interface StoredSession {
  accessToken: string
  user: GoogleUser
  configFolderId: string
}

// A KSeF auth failure is either "your permissions are wrong, keep the
// credentials and let the user fix them" or "these credentials are bad, drop
// them". Only the auth operation's verdict that the certificate is bad (status
// 460) drops them. A 401 is the short-lived operation token failing, and
// permission problems (415), server errors and network failures keep them.
function isInvalidCredentialsError(error: unknown): boolean {
  return error instanceof KsefAuthError && error.code === 460
}

export class Session {
  user = $state<GoogleUser | null>(null)
  accessToken = $state<string | null>(null)
  configFolderId = $state<string | null>(null)
  rootFolderId = $state<string | null>(null)
  ksefCredentials = $state<KsefCredentials | null>(null)
  ksefSessionToken = $state<string | null>(null)

  // Why the last KSeF connection attempt failed; null once connected.
  ksefError = $state<string | null>(null)

  // The Drive folder the user picked as the archive root, if any. Kept in
  // localStorage rather than the archive itself, since it has to be known
  // before the archive can be opened.
  archiveFolder = $state<DriveFile | null>(JSON.parse(localStorage.getItem(ARCHIVE_FOLDER_KEY) ?? 'null'))

  // Full Drive path of the archive root, for display. Filled in after open.
  archivePath = $state('')

  // Why the archive couldn't be opened, for the main screen.
  archiveError = $state<string | null>(null)

  restoring = $state(true)
  savingCredentials = $state(false)
  private driveSyncCount = $state(0)

  readonly isConnected = $derived(!!(this.ksefCredentials && this.ksefSessionToken))
  readonly driveSyncing = $derived(this.driveSyncCount > 0)

  // Every store that writes to Drive narrows the session the same way, so the
  // check lives here rather than once per store.
  requireDrive(): DriveContext {
    const { accessToken, rootFolderId, configFolderId } = this
    if (!accessToken || !rootFolderId || !configFolderId) throw new Error(i18n.t('session.connectDriveFirst'))
    return { accessToken, rootFolderId, configFolderId }
  }

  // The invoice DB is per-NIP. Without one there's no way to tell which DB to
  // read or rewrite, and an empty NIP would silently load an empty one.
  requireNip(): string {
    const nip = this.ksefCredentials?.nip
    if (!nip) throw new Error(i18n.t('session.connectKsefFirst'))
    return nip
  }

  requireKsefSession(): string {
    if (!this.ksefSessionToken) throw new Error(i18n.t('session.notConnectedKsef'))
    return this.ksefSessionToken
  }

  // Runs a Drive task in the background without blocking the caller, while
  // tracking it so the navbar can show a "syncing" indicator. Used for work
  // (like ensuring all 12 month folders exist) that shouldn't stall app init.
  runInBackground(task: () => Promise<unknown>) {
    this.driveSyncCount += 1
    task()
      .catch((error) => console.error('Background Drive sync failed:', error))
      .finally(() => (this.driveSyncCount -= 1))
  }

  private persist() {
    if (!this.accessToken || !this.user || !this.configFolderId) return
    const stored: StoredSession = {
      accessToken: this.accessToken,
      user: this.user,
      configFolderId: this.configFolderId,
    }
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(stored))
  }

  // Resolves the archive root and its .config folder (both idempotent
  // lookups), loads the category list, then kicks off the month-folder
  // backfill without blocking on a dozen Drive round-trips. Categories have
  // to be known first — they're what the backfill creates inside each month.
  private async openArchive(token: string): Promise<string> {
    let root = this.archiveFolder ?? (await ensureArchiveRoot(token))
    try {
      this.configFolderId = await ensureConfigFolder(token, root.id)
    } catch (error) {
      // A picked folder that can't be written (deleted, access revoked) must
      // not lock the user out: forget it and fall back to the default archive.
      if (!this.archiveFolder) throw error
      console.error('Picked archive folder unusable, using default:', error)
      localStorage.removeItem(ARCHIVE_FOLDER_KEY)
      this.archiveFolder = null
      root = await ensureArchiveRoot(token)
      this.configFolderId = await ensureConfigFolder(token, root.id)
    }
    this.rootFolderId = root.id
    this.runInBackground(async () => (this.archivePath = await folderPath(token, root.id)))
    await categoriesStore.load(token, this.configFolderId)
    await archiveSettings.load(token, this.configFolderId)
    this.runInBackground(() => ensureYearFolders(token, root.id, categoriesStore.names))
    return root.id
  }

  // Lets the user pick the archive root in Drive's own picker. Everything
  // loaded so far belongs to the old archive, so a pick reopens from scratch.
  async chooseArchiveFolder() {
    const folder = await pickFolder(this.requireDrive().accessToken)
    if (folder) this.setArchiveFolder(folder)
  }

  setArchiveFolder(folder: DriveFile | null) {
    if (folder) localStorage.setItem(ARCHIVE_FOLDER_KEY, JSON.stringify(folder))
    else localStorage.removeItem(ARCHIVE_FOLDER_KEY)
    location.reload()
  }

  private loadKsefCredentials(token: string, configFolderId: string) {
    return readJsonFile<KsefCredentials>(token, configFolderId, CREDENTIALS_FILENAME)
  }

  async restore() {
    try {
      // Earlier versions kept the whole session, KSeF key included, in localStorage. Drop that copy.
      localStorage.removeItem(STORAGE_KEY)
      const raw = sessionStorage.getItem(STORAGE_KEY)
      if (!raw) return

      const stored: StoredSession = JSON.parse(raw)
      try {
        await fetchGoogleUserInfo(stored.accessToken)
      } catch (error) {
        // Keep the stored session on a transient failure so a reload can
        // retry; only a rejected token warrants signing the user out.
        if (isRejectedToken(error)) sessionStorage.removeItem(STORAGE_KEY)
        throw error
      }

      this.accessToken = stored.accessToken
      this.user = stored.user
      this.configFolderId = stored.configFolderId

      await this.openArchive(stored.accessToken)
      // The archive's .config is the source of truth; the stored copy can be
      // stale or belong to another archive (e.g. after picking a folder).
      this.ksefCredentials = await this.loadKsefCredentials(stored.accessToken, this.configFolderId!)
      this.persist()
      if (this.ksefCredentials) void this.authenticateKsef(this.ksefCredentials)
    } catch (error) {
      console.error('Session restore failed:', error)
      if (this.user) this.archiveError = errorMessage(error, i18n.t('session.archiveOpenFailed'))
    } finally {
      this.restoring = false
    }
  }

  async login() {
    this.restoring = true
    try {
      const token = await requestGoogleAccessToken(GOOGLE_CLIENT_ID, DRIVE_SCOPE)
      this.accessToken = token
      this.user = await fetchGoogleUserInfo(token)

      await this.openArchive(token)
      this.ksefCredentials = await this.loadKsefCredentials(token, this.configFolderId!)
      this.persist()

      if (this.ksefCredentials) await this.authenticateKsef(this.ksefCredentials)
    } catch (error) {
      console.error('Login/init failed:', error)
      if (this.user) this.archiveError = errorMessage(error, i18n.t('session.archiveOpenFailed'))
    } finally {
      this.restoring = false
    }
  }

  // Ends the session with a page reload rather than resetting each store: a
  // fresh page holds nothing of this account, so loads and reads still in
  // flight cannot reach the next account. Invoice DB writes already queued are
  // let finish first: the reload would abort them and their filing would be lost.
  async logout() {
    await invoicesDb.idle()
    sessionStorage.removeItem(STORAGE_KEY)
    this.user = null
    this.accessToken = null
    this.configFolderId = null
    this.rootFolderId = null
    this.archivePath = ''
    this.archiveError = null
    this.ksefCredentials = null
    this.ksefSessionToken = null
    location.reload()
  }

  // Saves credentials to Drive, then immediately tries them against KSeF.
  async saveKsefCredentials(credentials: KsefCredentials) {
    if (!this.accessToken || !this.configFolderId || !this.user) {
      throw new Error(i18n.t('session.notConnectedDrive'))
    }

    this.savingCredentials = true
    try {
      await writeJsonFile(this.accessToken, this.configFolderId, CREDENTIALS_FILENAME, credentials)
      this.ksefCredentials = credentials
      this.persist()
      await this.authenticateKsef(credentials)
      // Credentials KSeF rejected were discarded: throw so the form shows the
      // error and does not navigate on as if they were saved.
      if (this.ksefError && !this.ksefCredentials) throw new Error(this.ksefError)
    } catch (error) {
      console.error('Save credentials failed:', error)
      throw error
    } finally {
      this.savingCredentials = false
    }
  }

  // Each call takes the next number. Only the newest may change the session:
  // an older call still in flight (its credentials were replaced) must not
  // overwrite the token, the error, or the credentials just saved.
  private authAttempt = 0

  async authenticateKsef(credentials: KsefCredentials) {
    const attempt = ++this.authAttempt
    this.ksefError = null
    try {
      const response = await authenticateWithKsef(credentials)
      if (attempt === this.authAttempt) this.ksefSessionToken = response.accessToken.token
    } catch (error) {
      console.error('KSEF auth failed:', error)
      if (attempt !== this.authAttempt) return
      this.ksefError = error instanceof Error ? error.message : String(error)
      if (isInvalidCredentialsError(error)) await this.discardKsefCredentials(attempt)
    }
  }

  private async discardKsefCredentials(attempt: number) {
    if (this.accessToken && this.configFolderId) {
      try {
        await deleteFileByName(this.accessToken, this.configFolderId, CREDENTIALS_FILENAME)
      } catch (error) {
        console.error('Failed to delete credentials:', error)
      }
    }
    // A save may have taken over while the file was being deleted.
    if (attempt !== this.authAttempt) return
    this.ksefCredentials = null
    this.ksefSessionToken = null
    this.persist()
  }
}

export const session = new Session()
