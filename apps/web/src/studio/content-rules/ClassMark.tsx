/** The name of a class of information, such as PROTECTED (GRD-3), as it stands beside a case, a document or a rule. */
import { type InformationClass, nameOfClass } from '@nexgile/agent-spec/classes'

/** The higher, the more it stands out. */
const LOOKS: Readonly<Record<InformationClass, string>> = {
  unofficial: 'bg-fill-selected text-secondary', official: 'bg-success-tint text-success', 'official-sensitive': 'bg-info-tint text-info',
  protected: 'bg-destructive-tint text-destructive', secret: 'bg-destructive-tint text-destructive', 'top-secret': 'bg-destructive-tint text-destructive',
}
export const ClassMark = ({ of }: { of: InformationClass }) => <span className={`inline-block shrink-0 rounded-full px-2.5 py-0.5 text-label-sm font-medium ${LOOKS[of]}`} data-class-mark={of}>{nameOfClass(of)}</span>
