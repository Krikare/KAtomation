export type AutomationState =
  | 'IDLE'
  | 'WAITING_FOR_LOGIN'
  | 'WAITING_FOR_CV'
  | 'WAITING_FOR_RESUME_UPLOAD'
  | 'RESUME_UPLOAD_IN_PROGRESS'
  | 'RESUME_UPLOAD_SUCCEEDED'
  | 'WAITING_FOR_PORTAL_RESUME_PROCESSING'
  | 'WAITING_FOR_FORM_READY'
  | 'APPLICATION_FORM_READY'
  | 'AUTOMATION_ACTIVE'
  | 'PARSING_CV'
  | 'ANALYZING_JOB'
  | 'SCANNING_FIELDS'
  | 'CLASSIFYING_QUESTIONS'
  | 'RESOLVING_ANSWERS'
  | 'FILLING_FIELDS'
  | 'VALIDATING_FIELDS'
  | 'RESOLVING_ERRORS'
  | 'NAVIGATING'
  | 'REVIEWING'
  | 'CORRECTING'
  | 'VALIDATION_FAILED'
  | 'SCAN_FAILED'
  | 'READY_TO_SUBMIT'
  | 'SUBMITTING'
  | 'CONFIRMING'
  | 'COMPLETED'
  | 'PAUSED'
  | 'FAILED';

export type FieldType =
  | 'text'
  | 'email'
  | 'tel'
  | 'number'
  | 'textarea'
  | 'select'
  | 'dropdown'
  | 'multiselect'
  | 'radio'
  | 'checkbox'
  | 'date'
  | 'month'
  | 'file'
  | 'contenteditable'
  | 'unknown';

export interface ScannedField {
  field_id: string;
  question_text: string;
  field_type: FieldType;
  available_options: string[];
  required: boolean;
  current_value: string;
  section_context: string;
  visibility: boolean;
  enabled: boolean;
  validation_status: string;
  selector: string;
  manual_edit?: boolean;
}

export interface AnswerDecision {
  field_id: string;
  category: string;
  predicted_answer: string | null;
  source: string;
  confidence: number;
  supporting_evidence: string[];
  validation_status: string;
  requires_user_input: boolean;
  abstained: boolean;
  option_match?: string | null;
}

export interface AutomationStatus {
  state: AutomationState;
  backendConnected: boolean;
  modelAvailable: boolean;
  company: string;
  jobTitle: string;
  detectedFields: number;
  completedFields: number;
  currentAction: string;
  progress: number;
  paused: boolean;
  lastError: string;
  workflowStage: string;
  blockingReason: string;
}

export const DEFAULT_AUTOMATION_STATUS: AutomationStatus = {
  state: 'IDLE',
  backendConnected: false,
  modelAvailable: false,
  company: '',
  jobTitle: '',
  detectedFields: 0,
  completedFields: 0,
  currentAction: 'Idle',
  progress: 0,
  paused: false,
  lastError: '',
  workflowStage: '',
  blockingReason: '',
};
