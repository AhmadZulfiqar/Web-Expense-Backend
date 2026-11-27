import mongoose from 'mongoose';

async function resolveSrvViaDoH(uri) {
  const parsed = new URL(uri);
  const host = parsed.hostname;

  const [srvRes, txtRes] = await Promise.all([
    fetch(`https://dns.google/resolve?name=_mongodb._tcp.${host}&type=SRV`).then((r) =>
      r.json()
    ),
    fetch(`https://dns.google/resolve?name=${host}&type=TXT`).then((r) => r.json()),
  ]);

  if (srvRes.Status !== 0 || !Array.isArray(srvRes.Answer) || srvRes.Answer.length === 0) {
    throw new Error(`Unable to resolve MongoDB SRV records for ${host}`);
  }

  const hosts = srvRes.Answer.map((ans) => {
    const parts = ans.data.trim().split(/\s+/);
    const port = parts[2] || '27017';
    const target = (parts[3] || '').replace(/\.$/, '');
    return `${target}:${port}`;
  }).join(',');

  const params = new URLSearchParams(parsed.search);

  if (txtRes.Status === 0 && Array.isArray(txtRes.Answer)) {
    for (const ans of txtRes.Answer) {
      const cleaned = ans.data.replace(/^"|"$/g, '').replace(/"\s*"/g, '');
      const txtParams = new URLSearchParams(cleaned);
      for (const [key, val] of txtParams.entries()) {
        if (!params.has(key)) {
          params.set(key, val);
        }
      }
    }
  }

  if (!params.has('tls') && !params.has('ssl')) {
    params.set('tls', 'true');
  }

  const auth =
    parsed.username || parsed.password
      ? `${parsed.username}:${parsed.password}@`
      : '';
  const dbPath = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : '/expense_tracker';
  const query = params.toString();

  return `mongodb://${auth}${hosts}${dbPath}${query ? `?${query}` : ''}`;
}

export default async function connectDB() {
  const uri = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/expense_tracker';

  try {
    const conn = await mongoose.connect(uri);
    console.log(`MongoDB connected: ${conn.connection.host}/${conn.connection.name}`);
  } catch (error) {
    const isSrvLookupError =
      uri.startsWith('mongodb+srv://') &&
      /querySrv|queryTxt|ECONNREFUSED|ENOTFOUND|ETIMEOUT/i.test(error.message);

    if (isSrvLookupError) {
      try {
        console.warn('SRV DNS lookup failed locally, resolving Atlas hosts via DoH...');
        const directUri = await resolveSrvViaDoH(uri);
        const conn = await mongoose.connect(directUri);
        console.log(`MongoDB connected: ${conn.connection.host}/${conn.connection.name}`);
        return;
      } catch (fallbackError) {
        console.error(`MongoDB connection error: ${fallbackError.message}`);
        process.exit(1);
      }
    }

    console.error(`MongoDB connection error: ${error.message}`);
    process.exit(1);
  }
}
