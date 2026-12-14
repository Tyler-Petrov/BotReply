function endpoint() {
  return new URLSearchParams(location.search).get('channel') === 'facebook'
    ? '/manage?channel=facebook'
    : '/manage';
}

export async function post<T>(body: object): Promise<T> {
  const response = await fetch(
    endpoint(),
    body instanceof Blob
      ? { method: 'POST', body }
      : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
  );
  const data = await response.json().catch(() => null);
  if (!response.ok)
    throw new Error(
      data?.message ||
        (response.status === 401 ? 'Sign in again to continue.' : 'Could not save. Please try again.')
    );
  return data;
}

export async function upload(file: File) {
  const source = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, 1280 / Math.max(source.width, source.height));
  canvas.width = Math.round(source.width * scale);
  canvas.height = Math.round(source.height * scale);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  source.close();
  for (const quality of [0.9, 0.73, 0.5]) {
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', quality)
    );
    if (blob && blob.size <= 450000) return (await post<{ url: string }>(blob)).url;
  }
  throw new Error('Try a smaller photo.');
}
