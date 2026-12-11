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
