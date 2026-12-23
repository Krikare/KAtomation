const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const PHONE_RE = /\+?\d[\d\s().-]{7,}\d/g;

export interface FieldDiagnostic {
  detectedQuestion: string;
  predictedCategory: string;
  answerSource: string;
  controlType: string;
  interactionAction: string;
  verification: 'successful' | 'unsuccessful';
  failureReason: string;
}

export function redactPersonalInformation(value: string): string {
  return (value || '')
    .replace(EMAIL_RE, '[redacted-email]')
    .replace(PHONE_RE, '[redacted-phone]');
}

export interface StartDiagnostic {
  documentId: string;
  sessionId: string;
  previousState: string;
  newState: string;
  workflowStage: string;
  evidence: string[];
  discoveredFields: number;
  resolvedFields: number;
  verifiedFields: number;
  navigationDecision: string;
  blockingReason: string;
}

export function recordStartDiagnostic(entry: StartDiagnostic): void {
  const redacted: StartDiagnostic = {
    documentId: entry.documentId,
    sessionId: entry.sessionId,
    previousState: entry.previousState,
    newState: entry.newState,
    workflowStage: entry.workflowStage,
    evidence: entry.evidence.map((item) => redactPersonalInformation(item)),
    discoveredFields: entry.discoveredFields,
    resolvedFields: entry.resolvedFields,
    verifiedFields: entry.verifiedFields,
    navigationDecision: entry.navigationDecision,
    blockingReason: redactPersonalInformation(entry.blockingReason),
  };
  try {
    console.info('[katomation-start]', JSON.stringify(redacted));
  } catch {
    // Diagnostics must never interrupt filling.
  }
}

export function recordFieldDiagnostic(entry: FieldDiagnostic): void {
  const redacted: FieldDiagnostic = {
    detectedQuestion: redactPersonalInformation(entry.detectedQuestion),
    predictedCategory: entry.predictedCategory,
    answerSource: entry.answerSource,
    controlType: entry.controlType,
    interactionAction: entry.interactionAction,
    verification: entry.verification,
    failureReason: redactPersonalInformation(entry.failureReason),
  };
  try {
    console.info('[katomation-field]', JSON.stringify(redacted));
  } catch {
    // Diagnostics must never interrupt filling.
  }
}
