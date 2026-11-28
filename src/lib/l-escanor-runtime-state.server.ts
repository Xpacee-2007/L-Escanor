let activeInferenceCount = 0;

export function beginActiveInference(): () => void {
  activeInferenceCount += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeInferenceCount = Math.max(0, activeInferenceCount - 1);
  };
}

export function getActiveInferenceCount(): number {
  return activeInferenceCount;
}
