function clientName(value) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error('Enter a client name.');
  }
  return value.trim();
}

export function createClient(data, name) {
  const client = { name: clientName(name), id: crypto.randomUUID() };
  return { ...data, clients: [...data.clients, client] };
}

export function renameClient(data, id, name) {
  const trimmed = clientName(name);
  if (!data.clients.some(client => client.id === id)) {
    throw new Error('Client no longer exists.');
  }
  return {
    ...data,
    clients: data.clients.map(client =>
      client.id === id ? { ...client, name: trimmed } : client
    ),
  };
}

export function videosForClient(data, clientId) {
  return data.videos.filter(video => video.clientId === clientId);
}

export function createVideo(data, clientId, title, deadline = null) {
  if (!data.clients.some(client => client.id === clientId)) {
    throw new Error('Client not found.');
  }
  if (typeof title !== 'string' || !title.trim()) {
    throw new Error('Enter a video title.');
  }
  if (deadline !== null) {
    const date = new Date(deadline);
    if (typeof deadline !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(deadline) ||
        !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== deadline) {
      throw new Error('Enter a valid deadline.');
    }
  }
  const video = {
    id: crypto.randomUUID(),
    clientId,
    title: title.trim(),
    status: 'Pending',
    deadline,
    revisionNotes: [],
  };
  return { ...data, videos: [...data.videos, video] };
}
