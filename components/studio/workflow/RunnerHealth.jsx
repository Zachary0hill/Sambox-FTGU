'use client';
import { useEffect, useState } from 'react';

export default function RunnerHealth() {
  const [worker, setWorker] = useState(undefined);
  useEffect(() => {
    const controller = new AbortController();
    async function refresh() {
      try {
        const res = await fetch('/api/operations', {cache:'no-store', signal:controller.signal});
        if (!res.ok) throw new Error();
        const data = await res.json();
        const row = data.workers.find(row=>row.job === 'automations' && row.scope === 'scheduler');
        setWorker(row ? {...row, checkedAt:Date.now()} : null);
      } catch { if (!controller.signal.aborted) setWorker(null); }
    }
    refresh();
    const timer = setInterval(refresh,60000);
    return () => { controller.abort(); clearInterval(timer); };
  }, []);
  const time = worker?.last_success_at;
  const fresh = time && worker.checkedAt - Date.parse(time) < 15 * 60000;
  const status = worker === undefined ? 'Checking…' : worker?.status === 'failed' ? 'Failed' : fresh ? 'Healthy' : 'Needs attention';
  return <div role="status"><strong>Workflow scheduler · {status}</strong>
    <div>{time ? 'Last successful tick ' + new Date(time).toLocaleString() : worker === undefined ? '' : 'No successful tick could be verified.'}</div>
    {!fresh && worker !== undefined && <small>Check the ftgu-automations schedule, the app URL and the cron secret in Supabase Vault.</small>}
  </div>;
}
