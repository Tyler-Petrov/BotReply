import { env } from '$env/dynamic/private';
import { connection, online } from './instagram';
import { hosted, origin } from './config';
import { clerkKey, multi, canConnect } from './auth';
import { get, stats, workspace, viewer, facebook, database } from './store';

export async function dashboard() {
  await database();
  const [c, workspaceData, report, last] = await Promise.all([
    connection(),
    workspace(),
    stats(),
    get('lastWebhook/' + viewer())
  ]);
  return {
    ...workspaceData,
    report,
    setup: {
      hosted,
      clerkKey,
      multi,
      facebook: facebook(),
      oauthEnabled: canConnect(facebook()),
      publicAccess: (facebook() ? env.META_FACEBOOK_PUBLIC_ACCESS : env.META_PUBLIC_ACCESS) === 'true',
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
