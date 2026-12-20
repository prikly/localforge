import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  GitCommitHorizontal,
  GitMerge,
  GitPullRequest,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { api, formatRelativeDate } from '../api.js';

function eventIcon(eventType) {
  switch (eventType) {
    case 'merge_conflict':
      return <AlertTriangle size={15} color="var(--amber)" />;
    case 'auto_merge':
    case 'approved':
      return <GitMerge size={15} color="var(--plum)" />;
    case 'rejected':
      return <XCircle size={15} color="var(--red)" />;
    case 'upstream_push':
    case 'agent_fix_push':
      return <GitCommitHorizontal size={15} color="var(--blue)" />;
    case 'repo_created':
      return <Sparkles size={15} color="var(--green)" />;
    default:
      return <GitPullRequest size={15} color="var(--green)" />;
  }
}

export default function ActivityView() {
  const { owner, name } = useParams();
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    api(`/api/repos/${owner}/${name}/activity`)
      .then((list) => {
        setEvents(list || []);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, [owner, name]);

  return (
    <div className="box">
      <div className="box-header">
        <span className="row" style={{ gap: 6 }}>
          <Activity size={15} />
          <strong>Agent &amp; Repository Activity</strong>
        </span>
        <span className="text-xs muted">{events.length} event(s)</span>
      </div>

      {loading ? (
        <div className="empty-state">Loading activity...</div>
      ) : events.length === 0 ? (
        <div className="empty-state">
          No agent activity yet. Use the simulation bar above to trigger an agent PR, merge conflict, or upstream push!
        </div>
      ) : (
        events.map((ev) => (
          <div key={ev.id} className="list-row" style={{ alignItems: 'center' }}>
            <div className="row" style={{ alignItems: 'flex-start', flex: 1 }}>
              <span style={{ marginTop: 2, flexShrink: 0 }}>{eventIcon(ev.eventType)}</span>
              <div>
                <div className="text-sm">
                  <strong>@{ev.actor}</strong>{' '}
                  <span className="badge text-xs" style={{ marginLeft: 4 }}>{ev.eventType.replaceAll('_', ' ')}</span>
                </div>
                <div className="text-sm muted mt-1">{ev.summary}</div>
              </div>
            </div>
            <div className="row" style={{ gap: 12, whiteSpace: 'nowrap' }}>
              <span className="text-xs subtle">{formatRelativeDate(ev.createdAt)}</span>
              {ev.targetUrl && (
                <Link to={ev.targetUrl} className="btn btn-sm">View</Link>
              )}
            </div>
          </div>
        ))
      )}
    </div>
  );
}
