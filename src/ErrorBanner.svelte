<script lang="ts">
  interface Props {
    message: string | null | undefined
  }

  let { message }: Props = $props()
</script>

{#if message}
  <div class="p-4 bg-red-50 border border-red-200 rounded-lg">
    <p class="text-sm text-red-600">{message}</p>
  </div>
{/if}
