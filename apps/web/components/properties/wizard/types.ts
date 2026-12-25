import type { PropertyRecord, UpdatePropertyInput } from '@resort/shared';

/** What each form step needs: the draft, and a way to save a patch. Resolves true when saved. */
export interface FormStepProps {
  property: PropertyRecord;
  formId: string;
  onSave: (patch: UpdatePropertyInput) => Promise<boolean>;
  /** Field paths the server rejected (dotted). */
  invalid: Set<string>;
}
