import { useEffect, useRef, useState } from 'react';

const empty = { rows: [], counts: {}, more: false };

async function readPage(sb, ws, query, category, cursor, signal) {
  const request = sb.rpc('search_workspace_activity', {
    p_workspace: ws, p_query: query, p_category: category,
    p_before: cursor?.created_at || null, p_before_id: cursor?.id || null,
  });
  const result = await (signal ? request.abortSignal(signal) : request);
  if (result.error) throw new Error(result.error.message);
  return result.data;
}

export function useActivityHistory(sb, ws, query, category, refreshedAt) {
  const [result, setResult] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const active = useRef(null);
  const key = JSON.stringify([ws, query, category]);
  useEffect(() => {
    if (!ws) return;
    const controller = new AbortController();
    active.current = controller;
    const timer = setTimeout(async () => {
      try {
        const data = await readPage(sb, ws, query, category, null, controller.signal);
        if (!controller.signal.aborted) setResult({ key, ...data });
      } catch (e) {
        if (!controller.signal.aborted) setResult({ key, ...empty, error: e.message });
      }
    }, 150);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [sb, ws, key, query, category, refreshedAt, attempt]);
  const current = result?.key === key ? result : { ...empty, loading: true };
  async function loadMore() {
    if (current.error) { setAttempt(x => x + 1); return; }
    if (!current.more || current.loading) return;
    const controller = active.current;
    const cursor = current.rows.at(-1);
    setResult({ ...current, loading: true });
    try {
      const data = await readPage(sb, ws, query, category, cursor, controller.signal);
      if (!controller.signal.aborted) setResult({ key, ...data, rows: current.rows.concat(data.rows) });
    } catch (e) {
      if (!controller.signal.aborted) setResult({ ...current, error: e.message, loading: false });
    }
  }
  async function exportRows() {
    const rows = [];
    let page;
    do {
      page = await readPage(sb, ws, query, category, rows.at(-1));
      rows.push(...page.rows);
    } while (page.more);
    return rows;
  }
  return { ...current, loadMore, exportRows };
}
