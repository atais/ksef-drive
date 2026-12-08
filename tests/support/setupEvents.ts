// Only event methods: defining window or self would send xadesjs and xml-core down their browser paths under Node.
const target = new EventTarget()
Object.assign(globalThis, {
  addEventListener: target.addEventListener.bind(target),
  removeEventListener: target.removeEventListener.bind(target),
  dispatchEvent: target.dispatchEvent.bind(target),
})
