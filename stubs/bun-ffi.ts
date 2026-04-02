export type FFIPointer = number;

export function dlopen(): never {
  throw new Error("bun:ffi is not available in clean-agent-standalone.");
}
