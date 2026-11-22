import { Link } from 'react-router-dom'
import { STAGES, guNum, stageStatus } from '../../lib/api'
import { StatusChip } from './common'

export default function StageRail({ project, current }) {
  return (
    <nav className="stage-rail" aria-label="Pipeline stages">
      <ol>
        {STAGES.map((s) => {
          const status = stageStatus(project, s)
          return (
            <li key={s.key} className={`stage ${s.key === current ? 'current' : ''} st-${status}`}>
              <Link to={`/dashboard/p/${project._id}/${s.key}`} aria-current={s.key === current ? 'step' : undefined}>
                <b className="num" aria-hidden="true">{guNum(s.n)}</b>
                <span className="names">
                  <span className="gu">{s.gu}</span>
                  <span className="en">{s.label}</span>
                </span>
              </Link>
              <div className="gate">
                <span className="mono">G{s.n}</span>
                <StatusChip status={status} />
              </div>
            </li>
          )
        })}
      </ol>
    </nav>
  )
}
