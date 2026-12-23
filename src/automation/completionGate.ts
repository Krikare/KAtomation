export interface ReadyToSubmitInput {
  reviewActive: boolean;
  submitVisible: boolean;
  auditPairCount: number;
  mismatchCount: number;
  unresolvedRequired: number;
  consentAuthorized: boolean;
  sessionId: string;
  verificationSessionId: string;
}

export interface ReadyToSubmitDecision {
  ok: boolean;
  reason: string;
}

export function evaluateReadyToSubmit(input: ReadyToSubmitInput): ReadyToSubmitDecision {
  if (!input.reviewActive) {
    return { ok: false, reason: 'The final Review page is not active.' };
  }
  if (!input.submitVisible) {
    return { ok: false, reason: 'A visible Submit control is not present on the Review page.' };
  }
  if (input.auditPairCount <= 0) {
    return { ok: false, reason: 'The Review audit did not collect any displayed application values.' };
  }
  if (input.mismatchCount > 0) {
    return { ok: false, reason: 'The Review audit still has unresolved discrepancies.' };
  }
  if (input.unresolvedRequired > 0) {
    return { ok: false, reason: 'Required fields are still unanswered or invalid.' };
  }
  if (!input.consentAuthorized) {
    return { ok: false, reason: 'Required consent has not been explicitly authorized.' };
  }
  if (!input.sessionId || input.verificationSessionId !== input.sessionId) {
    return { ok: false, reason: 'Review verification does not belong to the current application session.' };
  }
  return { ok: true, reason: '' };
}
