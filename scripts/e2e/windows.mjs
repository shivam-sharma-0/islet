export async function windowWithPage(app, file, timeout = 15000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const page = app.windows().find((candidate) => candidate.url().endsWith(file));
    if (page) return page;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`No window showing ${file}`);
}
