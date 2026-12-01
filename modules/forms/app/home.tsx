// The registration forms on the start page and the profile: a card while a form waits for the person (or a child), the
// dot on the Events tab, the list "My forms", and the event page section "Not cleared to play" for coaches and admins.
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useLocation } from "preact-iso";
import { useEffect } from "preact/hooks";
import { fullDate } from "../../../src/format";
import { Icon } from "../../../src/icons";
import { useMe } from "../../../src/session";
import { useQuery } from "../../../src/store";
import { Empty, ErrorBox, Spinner, TopBar, useDocumentTitle } from "../../../src/ui";
import type { EventDetail } from "../../../shared/types";
import type { MyForm, NotClearedSection } from "../types";

export const MINE_PATH = "/forms/mine";

function useMyForms() {
  return useQuery<{ forms: MyForm[] }>(MINE_PATH, { refreshMs: 120_000 });
}

/** Waiting: not answered, required answers missing, or something needed to play missing or out of date. */
const waits = (f: MyForm) => !f.status.answered || f.status.missing.length > 0 || f.status.missingToPlay.length > 0;

const href = (f: MyForm) => `/formulare/${f.form.id}/${f.person.id}`;

function statusLine(f: MyForm): string {
  if (!f.status.answered) {
    if (!f.form.dueOn) return t`To fill in`;
    const due = fullDate(f.form.dueOn);
    return t`To fill in by ${due}`;
  }
  if (f.status.missing.length) return t`Answers missing`;
  if (f.status.missingToPlay.length) {
    const items = f.status.missingToPlay.join(", ");
    return t`Not cleared to play: ${items}`;
  }
  return t`Complete`;
}

/** Pages that stay reachable while a form asked for when joining is open: the form itself, help, profile, legal, admin. */
const FREE_PATHS = ["/formulare", "/hilfe", "/profil", "/datenschutz", "/impressum", "/verwaltung", "/einladung", "/einrichtung", "/email"];

/** Due when joining: the account's own person has not given the answers required to save a form asked for when joining. */
const dueOnJoin = (f: MyForm, self: number) => f.form.onJoin && f.person.id === self && (!f.status.answered || f.status.missing.length > 0);

/**
 * App shell: a form asked for when joining comes first. Until its required answers are saved, every other page leads to
 * it; documents can follow later (the card and First steps keep reminding).
 */
export function JoinRedirect() {
  const me = useMe();
  const { path, route } = useLocation();
  const forms = useMyForms().data?.forms ?? [];
  const due = forms.find((f) => dueOnJoin(f, me.person.id));
  const target = due ? `/formulare/${due.form.id}/${due.person.id}?entrada=1` : null;
  useEffect(() => {
    if (!target || FREE_PATHS.some((p) => path.startsWith(p))) return;
    route(target, true);
  }, [target, path]);
  return null;
}

/** First steps on the start page: forms of the person or a child that still wait, first in the list. */
export function FirstStepsRows() {
  const me = useMe();
  const forms = (useMyForms().data?.forms ?? []).filter(waits);
  return (
    <>
      {forms.map((f) => {
        const name = f.person.firstName;
        const title = f.form.title;
        return (
          <li key={`${f.form.id}:${f.person.id}`}>
            <a class="list-row" href={href(f)}>
              <Icon name="edit" size={20} />
              <span class="main">
                <span class="title">{f.person.id !== me.person.id ? t`${title} for ${name}` : title}</span>
                <span class="sub">{statusLine(f)}</span>
              </span>
              <Icon name="chevron" size={18} />
            </a>
          </li>
        );
      })}
    </>
  );
}

export function EventsTabDot() {
  const forms = useMyForms().data?.forms ?? [];
  if (!forms.some(waits)) return null;
  return (
    <>
      <span class="dot" aria-hidden="true" />
      <span class="sr-only">
        <Trans>(form to fill in)</Trans>
      </span>
    </>
  );
}

export function FormCards() {
  const me = useMe();
  const forms = (useMyForms().data?.forms ?? []).filter(waits);
  return (
    <>
      {forms.map((f) => {
        const forOther = f.person.id !== me.person.id;
        const name = f.person.firstName;
        return (
          <a key={`${f.form.id}:${f.person.id}`} class="card card-body stack-sm forms-link forms-card" href={href(f)}>
            <div class="kicker">{forOther ? t`Form · ${name}` : t`Form`}</div>
            <strong>{f.form.title}</strong>
            <span class="small">{statusLine(f)}</span>
            <span class="btn btn-primary btn-sm forms-card-button">
              <Icon name="edit" size={16} />
              {f.status.answered ? <Trans>Complete</Trans> : <Trans>Fill in</Trans>}
            </span>
          </a>
        );
      })}
    </>
  );
}

export function MyFormsPage() {
  useDocumentTitle(t`My forms`);
  const me = useMe();
  const { data, error, reload } = useMyForms();
  return (
    <main class="page">
      <TopBar title={t`My forms`} back="/profil" />
      <div class="content stack">
        {error ? <ErrorBox error={error} onRetry={reload} /> : null}
        {!data && !error ? <Spinner /> : null}
        {data && !data.forms.length ? <Empty title={t`No forms`} icon="edit" /> : null}
        {data?.forms.map((f) => (
          <a key={`${f.form.id}:${f.person.id}`} class="card card-body stack-sm forms-link" href={href(f)}>
            {f.person.id !== me.person.id ? <div class="kicker">{f.person.firstName}</div> : null}
            <strong>{f.form.title}</strong>
            <span class={`small ${waits(f) ? "" : "muted"}`}>{statusLine(f)}</span>
          </a>
        ))}
      </div>
    </main>
  );
}

/** Event page, coaches and admins: participants who are not cleared to play, without what exactly is missing. */
export function NotClearedEventSection({ data }: { event: EventDetail; data: unknown; reload: () => void }) {
  const section = data as NotClearedSection | null;
  if (!section?.persons.length) return null;
  const count = section.persons.length;
  return (
    <section class="card card-body stack-sm" aria-label={t`Not cleared to play`}>
      <h2 class="section-title" style={{ margin: 0 }}>
        <Icon name="shield" size={18} /> <Trans>Not cleared to play</Trans> · {count}
      </h2>
      <p class="small muted">
        <Trans>Documents in the registration form are missing or out of date. Admins see the details.</Trans>
      </p>
      <ul class="forms-names">
        {section.persons.map((p) => (
          <li key={p.person.id}>
            {p.person.firstName} {p.person.lastName ? `${p.person.lastName.charAt(0)}.` : ""}
          </li>
        ))}
      </ul>
    </section>
  );
}
