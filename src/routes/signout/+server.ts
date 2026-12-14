import { redirect, type RequestHandler } from '@sveltejs/kit';
export const POST: RequestHandler = ({ cookies }) => {
  cookies.delete('__Host-owner', { path: '/', secure: true });
  redirect(303, '/signin');
};
