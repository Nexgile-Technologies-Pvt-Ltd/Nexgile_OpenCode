/** A dash that says what it stands for. */
export const None = ({ text }: { text: string }) => (
  <>
    <span aria-hidden>—</span>
    <span className="sr-only">{text}</span>
  </>
)
