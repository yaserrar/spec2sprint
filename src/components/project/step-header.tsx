import * as React from 'react';

/** The top of a step page: number and name, a title, one sentence, and the step's actions. */
export function StepHeader({ step, title, description, actions }: { step: string; title: string; description?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 pb-5">
      <div className="flex min-w-0 flex-col gap-1.5">
        <p className="eyebrow text-brand-muted">{step}</p>
        <h1 className="text-2xl tracking-tight">{title}</h1>
        {description ? <p className="max-w-2xl text-[14.5px] font-medium text-muted-foreground">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}
