import Link from 'next/link';

const steps = [
  ['Book', 'Share your link. Invitees pick a slot that respects your availability, buffers and Google Calendar.'],
  ['Record', 'Record the call in your browser. The audio goes straight to your own Google Drive.'],
  ['Get coached', 'Gemini scores the call against your goals and must-ask questions, then drafts the follow-up.'],
];

export default function Home() {
  return (
    <main className="mx-auto flex min-h-screen max-w-4xl flex-col px-6 py-16">
      <header className="flex items-center justify-between">
        <span className="text-lg font-semibold">Calendly Coach</span>
        <Link href="/login" className="btn">
          Sign in
        </Link>
      </header>

      <section className="mt-20">
        <h1 className="max-w-2xl text-4xl font-semibold tracking-tight sm:text-5xl">
          Scheduling that tells you how the call actually went.
        </h1>
        <p className="mt-5 max-w-xl text-lg text-slate-600">
          Set a goal for every meeting type. After each call you get a goal score, a blunt critique, the questions you
          missed and a next-step plan.
        </p>
        <div className="mt-8 flex gap-3">
          <Link href="/login?mode=signup" className="btn-primary px-5 py-2.5 text-base">
            Create your booking page
          </Link>
          <Link href="/dashboard" className="btn px-5 py-2.5 text-base">
            Open dashboard
          </Link>
        </div>
      </section>

      <ol className="mt-20 grid gap-4 sm:grid-cols-3">
        {steps.map(([title, body], index) => (
          <li key={title} className="card">
            <div className="text-xs font-medium text-brand-600">Step {index + 1}</div>
            <div className="mt-1 font-semibold">{title}</div>
            <p className="mt-2 text-sm text-slate-600">{body}</p>
          </li>
        ))}
      </ol>
    </main>
  );
}
