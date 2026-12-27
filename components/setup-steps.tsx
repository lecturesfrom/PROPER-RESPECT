import { setupSteps, type SetupProgress } from "@/src/client/setup-steps";
import styles from "./setup-steps.module.css";

const STATE_WORDS = { done: "Done. ", now: "Do this now. ", later: "" } as const;

/** The four steps to a live page, each a link to its part of the collection, with the parts most people skip under them. */
export function SetupSteps({ progress }: { progress: SetupProgress }) {
  return <nav aria-label="Your collection workspace">
    <ol className={styles.steps}>{setupSteps(progress).map((step, index) => <li key={step.id} className={styles.step} data-state={step.state}>
      <a href={step.href} aria-current={step.state === "now" ? "step" : undefined}>
        <span className={styles.number} aria-hidden="true">{step.state === "done" ? "✓" : index + 1}</span>
        <span className={styles.title}><span className="visually-hidden">{STATE_WORDS[step.state]}</span>{step.title}</span>
        <span className={styles.detail}>{step.detail}</span>
      </a>
    </li>)}</ol>
    <p className={styles.also}>
      <a href="#private-collection-title">Your tools</a>
      <a href="#collection-sources">Usage and accounts</a>
      <a href="#collection-data">Your data</a>
    </p>
  </nav>;
}
