import app from './.svelte-kit/cloudflare-worker.js';

export default {
  fetch: app.fetch,
  async scheduled(_controller, env, ctx) {
    const request = new Request(env.APP_ORIGIN + '/refresh', {
      headers: { authorization: 'Bearer ' + env.CRON_SECRET }
    });
    const response = await app.fetch(request, env, ctx);
    if (!response.ok) throw new Error('Check the Instagram connection in Replylane.');
  }
};
