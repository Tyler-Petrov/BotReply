import { env } from '$env/dynamic/private';
import { connection, online } from './instagram';
import { hosted, origin } from './config';
import { get, stats, workspace } from './store';

export async function dashboard() {
  const [c, workspaceData, report, last] = await Promise.all([
    connection(),
    workspace(),
    stats(),
    get('lastWebhook')
  ]);
  return {
    ...workspaceData,
    report,
    setup: {
      hosted,
      origin: hosted ? origin : '',
      scheduled: !!env.CRON_SECRET,
      ready: online(c),
      username: c?.username,
      checked: c?.checked,
      subscribed: c?.subscribed,
      verify: c && !c.checked ? c.verify : undefined,
      last: last ? Number(last) : undefined,
      problem: c?.problem,
      expires: c?.expires
    }
  };
}
