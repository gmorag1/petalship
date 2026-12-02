const NAME = __APP_NAME_JSON__;
const IDEA = __APP_IDEA_JSON__;

export default function Home() {
  return (
    <main className="mx-auto flex min-h-screen max-w-5xl flex-col justify-center gap-8 px-6 py-16 sm:px-10">
      <p className="w-fit rounded-full border border-line bg-card px-4 py-1.5 text-sm text-muted">Your new app</p>
      <h1 className="text-5xl font-semibold leading-[1.05] tracking-tight sm:text-7xl">
        {NAME}
        <span className="block font-display font-normal italic text-accent">is taking shape.</span>
      </h1>
      <p className="max-w-xl text-lg text-muted">{IDEA}</p>
      <div className="rounded-3xl border border-line bg-card p-6 shadow-sm">
        <p className="text-sm text-muted">Describe what you want in the chat and watch it change here.</p>
      </div>
    </main>
  );
}
