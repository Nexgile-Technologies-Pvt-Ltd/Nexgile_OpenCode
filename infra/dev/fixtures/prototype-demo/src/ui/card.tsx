/** The card of a repair: used by every page that shows one. */
export const Card = (props: { title: string; line: string }) => (
  <article class="card">
    <h3>{props.title}</h3>
    <p>{props.line}</p>
  </article>
)
