import { clerkKey } from '$lib/server/auth';
import { redirect } from '@sveltejs/kit';
export const load = () => {
  if (!clerkKey) redirect(303, '/signin');
  return { clerkKey };
};
