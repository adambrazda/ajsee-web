// Server-side policy. No I/O, no implicit test or preview bypass.
// Release A pins this source constant to false; Release B follows the environment.
// A missing setting must never switch off live features, so unset means active.
// Set AJSEE_PROTECTED_WRITE_MODE=hold to pause writes; unknown values also pause.
const RELEASE_ALLOWS_PROTECTED_WRITES = true;
export function protectedWriteMode(env = process.env) {
  const mode = env.AJSEE_PROTECTED_WRITE_MODE || 'active';
  return RELEASE_ALLOWS_PROTECTED_WRITES && mode === 'active' ? 'active' : 'hold';
}
export function protectedWritesAllowed(env = process.env) {
  return protectedWriteMode(env) === 'active';
}
