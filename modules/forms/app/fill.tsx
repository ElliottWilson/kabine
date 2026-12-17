// Filling in a form: the person themselves, a parent for a child, or an admin (recorded in the protocol). Fields whose
// conditions do not hold stay hidden; what is still missing shows at the top, live, by the same rules as the server.
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useLocation } from "preact-iso";
import type { ComponentChildren } from "preact";
import { useRef, useState } from "preact/hooks";
import { api } from "../../../src/api";
import { formatPhone } from "../../../shared/phone";
import { useClub } from "../../../src/club";
import { fullDate, todayLocal } from "../../../src/format";
import { Icon } from "../../../src/icons";
import { saveFile } from "../../../src/save-file";
import { useMe } from "../../../src/session";
import { invalidate, refreshVisible, useQuery } from "../../../src/store";
import { Button, ErrorBox, Field, Notice, Segmented, Spinner, TextField, toast, TopBar, useDocumentTitle } from "../../../src/ui";
import { zipStored } from "../../../shared/zip";
import { documentsFilename, documentsOf } from "../shared/documents";
import { formatCpf } from "../shared/cpf";
import { applies, formStatus, helpSegments, isFileAnswer, isWrong, OTHER, otherKey } from "../shared/rules";
import type { Answers, AnswerValue, FieldDef, FileAnswer, FileMeta, FormAnswersPage, FormStatus } from "../types";
import { prepareUpload } from "./shrink";

export function FormPage({ id, personId }: { id: string; personId: string }) {
  const path = `/forms/${id}/people/${personId}`;
  const { data, error, reload } = useQuery<FormAnswersPage>(path);
  // Opened by the app as the first page when joining (JoinRedirect, ?entrada=1)
  const joining = useLocation().query.entrada === "1";
  useDocumentTitle(data?.form.title ?? t`Form`);
  if (error)
    return (
      <main class="page">
        <TopBar title={t`Form`} back="/formulare" />
        <div class="content">
          <ErrorBox error={error} onRetry={reload} />
        </div>
      </main>
    );
  if (!data) return <Spinner />;
  return <FormEditor key={`${data.form.id}:${data.person.id}`} page={data} path={path} joining={joining} />;
}

/** What is missing, in words: to save, and to be cleared to play. Calm until the form was saved once. */
export function StatusNotice({ status, saved }: { status: FormStatus; saved: boolean }) {
  if (status.missing.length) {
    const items = status.missing.join(", ");
    return <Notice kind={saved ? "warn" : "info"}>{t`Still needed to save: ${items}`}</Notice>;
  }
  if (status.missingToPlay.length) {
    const items = status.missingToPlay.join(", ");
    return (
      <Notice kind="warn" icon="shield">
        {t`Not cleared to play yet. Missing or out of date: ${items}`}
      </Notice>
    );
  }
  return (
    <Notice icon="check">
      <Trans>Everything needed is there.</Trans>
    </Notice>
  );
}

function FormEditor({ page, path, joining }: { page: FormAnswersPage; path: string; joining: boolean }) {
  const { route } = useLocation();
  const [answers, setAnswers] = useState<Answers>(page.answers);
  const [loaded, setLoaded] = useState<Answers>(page.answers);
  const [files, setFiles] = useState<FileMeta[]>(page.files);
  const today = todayLocal();
  const fields = page.form.fields;
  const status = formStatus(fields, answers, today);
  const set = (key: string, value: AnswerValue | undefined) =>
    setAnswers((a) => {
      const next = { ...a };
      if (value === undefined) delete next[key];
      else next[key] = value;
      return next;
    });
  const me = useMe();
  const name = page.person.firstName;
  const forOther = page.person.id !== me.person.id;
  const due = page.form.dueOn ? fullDate(page.form.dueOn) : "";
  const save = async () => {
    // A fee plan not touched here is not sent: it may have been changed under Payments since this page was opened
    const plan = fields.find((f) => f.type === "plan")?.key;
    const same = plan && [plan, otherKey(plan)].every((k) => answers[k] === loaded[k]);
    const sent = same ? Object.fromEntries(Object.entries(answers).filter(([k]) => k !== plan && k !== otherKey(plan))) : answers;
    const res = await api.put<FormAnswersPage>(path, { answers: sent });
    setAnswers(res.answers);
    setLoaded(res.answers);
    setFiles(res.files);
    invalidate("/forms/");
    if (plan) invalidate("/dues/");
    toast(t`Saved.`);
    // Joining: with the required answers given, on to how the club reaches the person (push, e-mail, WhatsApp), then
    // into the app; documents can follow later. Wait for the fresh list, or JoinRedirect would still see the form as
    // missing and send the person straight back.
    if (joining) {
      await refreshVisible();
      route("/profil/erreichbarkeit?entrada=1", true);
    }
  };
  return (
    <main class="page">
      <TopBar
        title={page.form.title}
        kicker={forOther ? name : undefined}
        back={joining ? undefined : page.asAdmin ? `/verwaltung/formulare/${page.form.id}` : "/formulare"}
      />
      <div class="content stack">
        {page.asAdmin ? <Notice kind="warn">{t`You are looking at ${name}'s answers as an admin. Opening answers and documents is recorded in the protocol.`}</Notice> : null}
        {joining ? (
          <Notice>
            <Trans>Welcome! Before you start, please fill in your registration. Documents can follow later; until then you are not cleared to play.</Trans>
          </Notice>
        ) : null}
        {page.form.intro ? <p class="forms-intro">{page.form.intro}</p> : null}
        {due ? <p class="small muted">{t`Please fill in by ${due}.`}</p> : null}
        <StatusNotice status={status} saved={page.status.answered} />
        <DownloadDocuments page={page} answers={answers} files={files} today={today} />
        <section class="card card-body stack">
          {fields
            .filter((f) => applies(f, fields, answers, today))
            .map((f) => (
              <FieldInput
                key={f.key}
                field={f}
                answers={answers}
                set={set}
                meta={files.find((x) => isFileAnswer(answers[f.key]) && x.id === (answers[f.key] as FileAnswer).file) ?? null}
                uploadPath={`${path}/files?field=${encodeURIComponent(f.key)}`}
                onUploaded={(meta) => setFiles((list) => [...list.filter((x) => x.fieldKey !== f.key || x.id === (answers[f.key] as FileAnswer | undefined)?.file), meta])}
              />
            ))}
        </section>
        <Button variant="primary" block onClick={save}>
          <Trans>Save</Trans>
        </Button>
      </div>
    </main>
  );
}

/** All documents of this form in one ZIP file. Each is loaded like a single one, so an admin's access is recorded too. */
function DownloadDocuments({ page, answers, files, today }: { page: FormAnswersPage; answers: Answers; files: FileMeta[]; today: string }) {
  const person = [page.person.firstName, page.person.lastName].filter(Boolean).join(" ");
  const documents = documentsOf(person, page.form.fields, answers, files, today);
  const count = documents.length;
  if (!count) return null;
  const download = async () => {
    const entries = await Promise.all(
      documents.map(async (d): Promise<[string, Uint8Array]> => [d.name, new Uint8Array(await (await api.file(`/forms/files/${d.id}`)).arrayBuffer())]),
    );
    saveFile(new Blob([zipStored(entries) as BlobPart], { type: "application/zip" }), documentsFilename(page.form.title, person));
  };
  return (
    <div class="stack-sm">
      <Button block icon="download" onClick={download}>
        {t`Download all documents (${count})`}
      </Button>
      {page.asAdmin ? (
        <p class="small muted">
          <Trans>One ZIP file with personal documents. Please delete it from your device once you have passed it on.</Trans>
        </p>
      ) : null}
    </div>
  );
}

function labelOf(f: FieldDef): string {
  return f.required ? `${f.label} *` : f.label;
}

/** The help text with its links (shared/rules.ts, helpSegments), opened in a new tab. */
function HelpText({ help }: { help: string }) {
  return (
    <>
      {helpSegments(help).map((s) =>
        s.href ? (
          <a href={s.href} target="_blank" rel="noopener">
            {s.text}
          </a>
        ) : (
          s.text
        ),
      )}
    </>
  );
}

function hintOf(f: FieldDef): ComponentChildren {
  const parts: string[] = [];
  if (f.oneOf) parts.push(t`One of these is enough.`);
  if (f.playRequired) parts.push(t`Needed to play.`);
  if (f.validity === "currentYear") parts.push(t`Must be from this year.`);
  if (f.validity === "notExpired") parts.push(t`Must still be valid.`);
  if (!f.help && !parts.length) return undefined;
  return (
    <>
      {f.help ? <HelpText help={f.help} /> : null}
      {f.help && parts.length ? " " : ""}
      {parts.join(" ")}
    </>
  );
}

function FieldInput(props: {
  field: FieldDef;
  answers: Answers;
  set: (key: string, value: AnswerValue | undefined) => void;
  meta: FileMeta | null;
  uploadPath: string;
  onUploaded: (meta: FileMeta) => void;
}) {
  const { field: f, answers, set } = props;
  const v = answers[f.key];
  const text = (x: string) => (x.trim() ? x : undefined);
  switch (f.type) {
    case "text":
      return <TextField label={labelOf(f)} hint={hintOf(f)} value={typeof v === "string" ? v : ""} onInput={(x) => set(f.key, text(x))} maxLength={200} />;
    case "longtext":
      return (
        <Field label={labelOf(f)} hint={hintOf(f)}>
          {(id) => <textarea id={id} class="textarea" rows={4} maxLength={2000} value={typeof v === "string" ? v : ""} onInput={(e) => set(f.key, text(e.currentTarget.value))} />}
        </Field>
      );
    case "phone":
    case "cpf":
      return <CheckedNumber field={f} value={typeof v === "string" ? v : ""} onInput={(x) => set(f.key, text(x))} />;
    case "number":
      return (
        <TextField
          label={labelOf(f)}
          hint={hintOf(f)}
          type="number"
          value={typeof v === "number" ? String(v) : ""}
          onInput={(x) => set(f.key, x.trim() === "" || !Number.isFinite(Number(x)) ? undefined : Number(x))}
        />
      );
    case "date":
      return <TextField label={labelOf(f)} hint={hintOf(f)} type="date" value={typeof v === "string" ? v : ""} onInput={(x) => set(f.key, x || undefined)} />;
    case "plan":
    case "choice": {
      if (f.planFixed)
        return (
          <Field label={f.label} hint={t`Only an admin can change this.`}>
            {() => <p>{f.plans?.map((p) => p.label).join(", ")}</p>}
          </Field>
        );
      const other = answers[otherKey(f.key)];
      const options = f.type === "plan" ? (f.plans ?? []).map((p) => ({ value: p.plan, label: p.label })) : (f.options ?? []).map((o) => ({ value: o, label: o }));
      return (
        <>
          <Field label={labelOf(f)} hint={hintOf(f)}>
            {(id) => (
              <select id={id} class="input" value={typeof v === "string" ? v : ""} onChange={(e) => set(f.key, e.currentTarget.value || undefined)}>
                <option value="">{t`Please choose`}</option>
                {options.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
                {f.otherOption ? <option value={OTHER}>{t`Other`}</option> : null}
              </select>
            )}
          </Field>
          {v === OTHER ? (
            <OtherText field={f} value={typeof other === "string" ? other : ""} onInput={(x) => set(otherKey(f.key), text(x))} />
          ) : null}
        </>
      );
    }
    case "multi": {
      const picked = Array.isArray(v) ? v : [];
      return (
        <Field label={labelOf(f)} hint={hintOf(f)}>
          {() => (
            <div class="chips">
              {(f.options ?? []).map((o) => {
                const on = picked.includes(o);
                return (
                  <button
                    key={o}
                    type="button"
                    class={`chip ${on ? "selected" : ""}`}
                    aria-pressed={on}
                    onClick={() => {
                      const next = on ? picked.filter((x) => x !== o) : [...picked, o];
                      set(f.key, next.length ? next : undefined);
                    }}
                  >
                    {o}
                  </button>
                );
              })}
            </div>
          )}
        </Field>
      );
    }
    case "yesno":
      return (
        <Field label={labelOf(f)} hint={hintOf(f)}>
          {() => (
            <Segmented
              label={f.label}
              value={v === "yes" || v === "no" ? v : ("" as "yes" | "no")}
              options={[
                { value: "yes", label: t`Yes` },
                { value: "no", label: t`No` },
              ]}
              onChange={(x) => set(f.key, x)}
            />
          )}
        </Field>
      );
    case "consent":
      return (
        <label class="forms-consent">
          <input type="checkbox" checked={v === true} onChange={(e) => set(f.key, e.currentTarget.checked ? true : undefined)} />
          <span>
            {labelOf(f)}
            {f.help || f.playRequired ? <span class="small muted forms-consent-help">{hintOf(f)}</span> : null}
          </span>
        </label>
      );
    case "file":
      return <FileInput {...props} />;
  }
}

/** What "Other" means, always needed once it is picked; said when the field is left empty. */
function OtherText({ field: f, value, onInput }: { field: FieldDef; value: string; onInput: (v: string) => void }) {
  const [left, setLeft] = useState(false);
  const plan = f.type === "plan";
  const label = plan ? t`Which amount, and how often?` : t`Other: which?`;
  return (
    <TextField
      label={`${label} *`}
      hint={plan ? t`The club decides and sets it up for you.` : undefined}
      error={!left || value.trim() ? null : plan ? t`Please write the amount, or choose another option.` : t`Please write what you mean, or choose another option.`}
      value={value}
      onInput={onInput}
      onBlur={() => setLeft(true)}
      maxLength={200}
    />
  );
}

/**
 * CPF or phone number: written the same way for everyone, and said at once when it cannot be right. While someone is
 * still typing, only a CPF with all its digits is judged; the rest when they leave the field.
 */
function CheckedNumber({ field: f, value, onInput }: { field: FieldDef; value: string; onInput: (v: string) => void }) {
  const { country } = useClub();
  const [left, setLeft] = useState(value !== "");
  const cpf = f.type === "cpf";
  const complete = cpf && value.replace(/\D/g, "").length === 11;
  const wrong = (left || complete) && isWrong(f, value, country);
  return (
    <TextField
      label={labelOf(f)}
      hint={hintOf(f)}
      error={!wrong ? null : cpf ? t`This CPF is not valid. Please check the digits.` : t`Please enter the number with area code, e.g. +55 21 99999-9999.`}
      type={cpf ? "text" : "tel"}
      inputMode={cpf ? "numeric" : undefined}
      autoComplete={cpf ? "off" : "tel"}
      placeholder={cpf ? "000.000.000-00" : undefined}
      value={value}
      onInput={(x) => {
        setLeft(false);
        // Deleting stays as typed, or the dots would come straight back
        onInput(cpf && x.length > value.length ? formatCpf(x) : x);
      }}
      onBlur={() => {
        setLeft(true);
        const tidy = cpf ? formatCpf(value) : formatPhone(value, country);
        if (value && tidy && tidy !== value) onInput(tidy);
      }}
      maxLength={30}
    />
  );
}

function FileInput({ field: f, answers, set, meta, uploadPath, onUploaded }: Parameters<typeof FieldInput>[0]) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const v = answers[f.key];
  const current = isFileAnswer(v) ? v : null;
  const pick = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      const blob = await prepareUpload(file);
      const uploaded = await api.upload<FileMeta>(uploadPath, blob);
      onUploaded(uploaded);
      set(f.key, { file: uploaded.id, date: current?.date ?? null });
    } catch (err) {
      toast(err instanceof Error ? err.message : t`The upload did not work.`, "error");
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };
  return (
    <Field label={labelOf(f)} hint={hintOf(f)}>
      {(id) => (
        <div class="stack-sm">
          {current ? (
            <div class="forms-file">
              <Icon name={meta?.mime === "application/pdf" ? "download" : "image"} size={18} />
              <a href={`/api/forms/files/${current.file}`} target="_blank" rel="noopener">
                {meta?.mime === "application/pdf" ? t`PDF uploaded` : t`Photo uploaded`}
              </a>
              <Button size="sm" variant="ghost" icon="trash" onClick={() => set(f.key, undefined)}>
                <Trans>Remove</Trans>
              </Button>
            </div>
          ) : null}
          <input id={id} ref={input} type="file" accept="image/*,application/pdf" class="sr-only" onChange={(e) => void pick(e.currentTarget.files?.[0])} />
          <Button size="sm" icon="camera" disabled={busy} onClick={() => input.current?.click()}>
            {busy ? t`Uploading…` : current ? t`Replace` : t`Upload photo or PDF`}
          </Button>
          {f.fileDate && current ? (
            <TextField
              label={f.fileDate === "issued" ? t`Issued on` : t`Valid until`}
              type="date"
              value={current.date ?? ""}
              onInput={(x) => set(f.key, { file: current.file, date: x || null })}
            />
          ) : null}
        </div>
      )}
    </Field>
  );
}
