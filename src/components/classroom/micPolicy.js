/**
 * Microphone policy is deliberately independent from cameraPolicy.
 * Camera access is managed only by the explicit camera controls so changing
 * who may speak can never silently open or close cameras.
 */
export function nextMicPolicyControls(micPolicy) {
  return {
    micPolicy: micPolicy === 'reciter_only' ? 'open' : 'reciter_only',
  };
}
