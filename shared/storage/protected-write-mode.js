// Server-side policy. No I/O, no implicit test or preview bypass.
export function protectedWriteMode(env = process.env) {
  return env.AJSEE_PROTECTED_WRITE_MODE === 'active' ? 'active' : 'hold';
}
export function protectedWritesAllowed(env = process.env) {
  return protectedWriteMode(env) === 'active';
}
