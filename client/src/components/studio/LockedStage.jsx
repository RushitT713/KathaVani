import { Link } from 'react-router-dom'
import { STAGES } from '../../lib/api'

/** Stages 3–5 arrive in later milestones; earlier stages show what to approve first. */
export default function LockedStage({ project, stage }) {
  const prev = STAGES[stage.n - 2]
  const prevApproved = project.gates?.[prev.gate]?.approved
  return (
    <section className="card empty">
      <span className="label">Stage {stage.n} · {stage.label}</span>
      <p className="gu-title">{stage.gu}</p>
      {prevApproved ? (
        <p className="muted">This stage is being built (milestone M{stage.n - 1}). Everything approved so far is saved.</p>
      ) : (
        <>
          <p className="muted">Locked until {prev.label} is approved (G{prev.n}).</p>
          <Link className="btn sm" to={`/dashboard/p/${project._id}/${prev.key}`}>Go to {prev.label}</Link>
        </>
      )}
    </section>
  )
}
