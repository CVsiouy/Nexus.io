/** Is the player typing (their name, say)? Then letter keys are not controls. */
export function isTypingInto(event) {
  const el = event?.target;
  return !!el?.tagName && (['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName.toUpperCase()) || el.isContentEditable === true);
}
