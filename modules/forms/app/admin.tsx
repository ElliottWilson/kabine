// Administration of the registration forms: the list, a form's answers (who is not cleared to play) and its builder.
import { plural, t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useLocation } from "preact-iso";
import { useState } from "preact/hooks";
import { api } from "../../../src/api";
import { useModule } from "../../../src/club";
import { reachable, reachLabel } from "../../../src/reach";
import { useMe } from "../../../src/session";
import { invalidate, useQuery } from "../../../src/store";
import {
  Button,
  confirmDialog,
  Empty,
  ErrorBox,
  Field,
  Notice,
  Segmented,
  Spinner,
  SwitchRow,
  TextField,
  toast,
  TopBar,
  useDocumentTitle,
} from "../../../src/ui";
import {
  FIELD_TYPES,
  type Condition,
  type FieldDef,
  type FieldType,
  type FormAdminSummary,
  type FormAnswerRow,
  type FormDef,
} from "../types";

const typeLabels = (): Record<FieldType, string> => ({
  text: t`Short text`,
  longtext: t`Long text`,
  phone: t`Telephone`,
  cpf: t`CPF (Brazilian tax number)`,
  number: t`Number`,
  date: t`Date`,
  choice: t`Choice (one)`,
  multi: t`Choice (several)`,
  yesno: t`Yes / no`,
  consent: t`Consent checkbox`,
  file: t`Photo or PDF`,
  plan: t`Membership fee plan`,
});

export function AdminFormsPage() {
  useDocumentTitle(t`Registration forms`);
  const { route } = useLocation();
  const { data, error, reload } = useQuery<{ forms: FormAdminSummary[] }>(
    "/forms/admin",
  );
  const [title, setTitle] = useState("");
  const create = async () => {
    const res = await api.post<{ id: number }>("/forms/admin", { title });
    invalidate("/forms/");
    route(`/verwaltung/formulare/${res.id}`);
  };
  return (
    <main class="page">
      <TopBar title={t`Registration forms`} back="/verwaltung" />
      <div class="content stack">
        {error ? <ErrorBox error={error} onRetry={reload} /> : null}
        {!data && !error ? <Spinner /> : null}
        {data && !data.forms.length ? (
          <Empty title={t`No forms yet`} icon="edit" />
        ) : null}
        {data?.forms.map((f) => {
          const answered = f.answered;
          const all = f.targets;
          const notCleared = f.notCleared;
          return (
            <a
              key={f.id}
              class="card card-body stack-sm forms-link"
              href={`/verwaltung/formulare/${f.id}`}
            >
              <div class="kicker">{f.isOpen ? t`Open` : t`In preparation`}</div>
              <strong>{f.title}</strong>
              <span class="small">
                {t`${answered} of ${all} answered`}
                {notCleared
                  ? ` · ${plural(notCleared, { one: "# not cleared to play", other: "# not cleared to play" })}`
                  : ""}
              </span>
            </a>
          );
        })}
        <section class="card card-body stack-sm" aria-label={t`New form`}>
          <TextField
            label={t`New form`}
            placeholder={t`e.g. Registration 2026`}
            value={title}
            onInput={setTitle}
            maxLength={120}
          />
          <Button
            variant="primary"
            icon="plus"
            disabled={!title.trim()}
            onClick={create}
          >
            <Trans>Create</Trans>
          </Button>
        </section>
      </div>
    </main>
  );
}

export function AdminFormPage({ id }: { id: string }) {
  const path = `/forms/admin/${id}`;
  const { data, error, reload } = useQuery<{
    form: FormDef;
    rows: FormAnswerRow[];
  }>(path);
  const [tab, setTab] = useState<"answers" | "form" | null>(null);
  useDocumentTitle(data?.form.title ?? t`Registration forms`);
  if (error)
    return (
      <main class="page">
        <TopBar title={t`Registration forms`} back="/verwaltung/formulare" />
        <div class="content">
          <ErrorBox error={error} onRetry={reload} />
        </div>
      </main>
    );
  if (!data) return <Spinner />;
  const shown = tab ?? (data.form.isOpen ? "answers" : "form");
  return (
    <main class="page">
      <TopBar title={data.form.title} back="/verwaltung/formulare" />
      <div class="content stack">
        <Segmented
          label={t`View`}
          value={shown}
          options={[
            { value: "answers", label: t`Answers` },
            { value: "form", label: t`Form` },
          ]}
          onChange={setTab}
        />
        {shown === "answers" ? (
          <Answers form={data.form} rows={data.rows} />
        ) : (
          <Builder key={data.form.id} form={data.form} onSaved={reload} />
        )}
      </div>
    </main>
  );
}

type RowFilter = "all" | "notCleared" | "notAnswered";

function Answers({ form, rows }: { form: FormDef; rows: FormAnswerRow[] }) {
  const [filter, setFilter] = useState<RowFilter>("all");
  const shown = rows.filter((r) =>
    filter === "notCleared"
      ? r.status.missingToPlay.length > 0
      : filter === "notAnswered"
        ? !r.status.answered
        : true,
  );
  const answered = rows.filter((r) => r.status.answered).length;
  const notCleared = rows.filter((r) => r.status.missingToPlay.length).length;
  const all = rows.length;
  return (
    <>
      <p class="small muted">
        {t`${answered} of ${all} answered`}
        {notCleared
          ? ` · ${plural(notCleared, { one: "# not cleared to play", other: "# not cleared to play" })}`
          : ""}
      </p>
      {!form.isOpen ? (
        <Notice>{t`The form is in preparation. Players see it once you open it under Form.`}</Notice>
      ) : null}
      <Segmented
        label={t`Show`}
        value={filter}
        options={[
          { value: "all", label: t`All` },
          { value: "notCleared", label: t`Not cleared` },
          { value: "notAnswered", label: t`Not answered` },
        ]}
        onChange={setFilter}
      />
      {!shown.length ? <p class="small muted">{t`Nobody here.`}</p> : null}
      <ul class="forms-rows">
        {shown.map((r) => {
          const items = r.status.missingToPlay.join(", ");
          const channels = reachLabel(r.reach);
          return (
            <li key={r.person.id}>
              <a
                class="card card-body stack-sm forms-link"
                href={`/formulare/${form.id}/${r.person.id}`}
              >
                <div class="row-gap forms-row-head">
                  <strong>
                    {r.person.firstName} {r.person.lastName ?? ""}
                  </strong>
                  <span class="small muted">{r.teams.join(", ")}</span>
                </div>
                <span class="small">
                  {!r.status.answered
                    ? t`Not answered`
                    : r.status.missing.length
                      ? t`Answers missing`
                      : r.status.missingToPlay.length
                        ? t`Not cleared to play: ${items}`
                        : t`Complete`}
                </span>
                {/* How the club reaches the person: push, e-mail, WhatsApp */}
                <span class={`small ${reachable(r.reach) ? "muted" : "warn-text"}`}>{t`Notifications: ${channels}`}</span>
              </a>
            </li>
          );
        })}
      </ul>
      <a
        class="btn btn-secondary"
        href={`/api/forms/admin/${form.id}/export`}
        download
      >
        <Trans>Download as CSV (without documents)</Trans>
      </a>
    </>
  );
}

function nextKey(fields: FieldDef[]): string {
  const n = Math.max(
    0,
    ...fields.map((f) => Number(/^f(\d+)$/.exec(f.key)?.[1] ?? 0)),
  );
  return `f${n + 1}`;
}

function Builder({ form, onSaved }: { form: FormDef; onSaved: () => void }) {
  const me = useMe();
  const { route } = useLocation();
  const [draft, setDraft] = useState<FormDef>(form);
  const [adding, setAdding] = useState<FieldType>("text");
  // The fee plan: only with the membership fees, and once per form
  const dues = useModule("dues");
  const types = FIELD_TYPES.filter((x) => x !== "plan" || (dues && !draft.fields.some((f) => f.type === "plan")));
  // Questions are collapsed to one line; a new one and the one being edited are open
  const [open, setOpen] = useState<string | null>(null);
  const update = (patch: Partial<FormDef>) =>
    setDraft((d) => ({ ...d, ...patch }));
  const setField = (i: number, f: FieldDef) =>
    update({ fields: draft.fields.map((x, j) => (j === i ? f : x)) });
  const move = (i: number, by: number) => {
    const list = [...draft.fields];
    const [f] = list.splice(i, 1);
    list.splice(i + by, 0, f!);
    update({ fields: list });
  };
  const put = (d: FormDef) =>
    api.put(`/forms/admin/${form.id}`, {
      title: d.title,
      intro: d.intro,
      fields: d.fields,
      teamIds: d.teamIds?.length ? d.teamIds : null,
      dueOn: d.dueOn || null,
      isOpen: d.isOpen,
      onJoin: d.onJoin,
    });
  const save = async () => {
    await put(draft);
    invalidate("/forms/");
    toast(t`Saved.`);
    onSaved();
  };
  // Like every switch in the app, opening saves at once (with the form as it stands)
  const setFormOpen = async (isOpen: boolean) => {
    const next = { ...draft, isOpen };
    await put(next);
    setDraft(next);
    invalidate("/forms/");
    toast(isOpen ? t`The form is open: the players see it now.` : t`The form is hidden from the players.`);
    onSaved();
  };
  const setOnJoin = async (onJoin: boolean) => {
    const next = { ...draft, onJoin };
    await put(next);
    setDraft(next);
    invalidate("/forms/");
    onSaved();
  };
  const remove = async () => {
    const title = form.title;
    const ok = await confirmDialog({
      title: t`Delete form?`,
      message: t`“${title}” is deleted with all answers and documents. This cannot be undone.`,
      confirmLabel: t`Delete`,
      danger: true,
    });
    if (!ok) return;
    await api.del(`/forms/admin/${form.id}`);
    invalidate("/forms/");
    route("/verwaltung/formulare");
  };
  const teamIds = draft.teamIds ?? [];
  return (
    <>
      <section class="card card-body stack">
        <TextField
          label={t`Title`}
          value={draft.title}
          onInput={(v) => update({ title: v })}
          maxLength={120}
        />
        <Field label={t`Introduction (optional)`}>
          {(id) => (
            <textarea
              id={id}
              class="textarea"
              rows={3}
              maxLength={2000}
              value={draft.intro ?? ""}
              onInput={(e) => update({ intro: e.currentTarget.value || null })}
            />
          )}
        </Field>
        <Field
          label={t`Who fills it in`}
          hint={t`The players of the chosen teams; none chosen: the players of every team.`}
        >
          {() => (
            <div class="chips">
              {me.manageableTeams.map((tm) => {
                const on = teamIds.includes(tm.id);
                return (
                  <button
                    key={tm.id}
                    type="button"
                    class={`chip ${on ? "selected" : ""}`}
                    aria-pressed={on}
                    onClick={() =>
                      update({
                        teamIds: on
                          ? teamIds.filter((x) => x !== tm.id)
                          : [...teamIds, tm.id],
                      })
                    }
                  >
                    {tm.name}
                  </button>
                );
              })}
            </div>
          )}
        </Field>
        <TextField
          label={t`Due date (optional)`}
          type="date"
          value={draft.dueOn ?? ""}
          onInput={(v) => update({ dueOn: v || null })}
          hint={t`Reminders 3 days and 1 day before.`}
        />
        <SwitchRow
          label={t`Open for the players`}
          sub={t`Off while you prepare it.`}
          checked={draft.isOpen}
          onChange={setFormOpen}
        />
        <SwitchRow
          label={t`Fill in when joining`}
          sub={t`The app opens the form first until the answers required to save are given. Documents can follow later.`}
          checked={draft.onJoin}
          onChange={setOnJoin}
        />
      </section>

      {draft.fields.map((f, i) => (
        <FieldEditor
          key={f.key}
          open={open === f.key}
          onToggle={() => setOpen(open === f.key ? null : f.key)}
          field={f}
          fields={draft.fields}
          onChange={(x) => setField(i, x)}
          onMove={(by) => move(i, by)}
          first={i === 0}
          last={i === draft.fields.length - 1}
          onRemove={() =>
            update({ fields: draft.fields.filter((_, j) => j !== i) })
          }
        />
      ))}

      <section class="card card-body stack-sm" aria-label={t`Add a field`}>
        <Field label={t`Add a field`}>
          {(id) => (
            <select
              id={id}
              class="input"
              value={adding}
              onChange={(e) => setAdding(e.currentTarget.value as FieldType)}
            >
              {types.map((x) => (
                <option key={x} value={x}>
                  {typeLabels()[x]}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Button
          icon="plus"
          onClick={() => {
            const key = nextKey(draft.fields);
            update({
              fields: [
                ...draft.fields,
                {
                  key,
                  type: adding,
                  label: typeLabels()[adding],
                  ...(adding === "choice" || adding === "multi"
                    ? { options: [t`Option 1`] }
                    : {}),
                  ...(adding === "plan" ? { otherOption: true } : {}),
                },
              ],
            });
            setOpen(key);
            if (adding === "plan") setAdding("text");
          }}
        >
          <Trans>Add</Trans>
        </Button>
      </section>

      <Button variant="primary" block onClick={save}>
        <Trans>Save form</Trans>
      </Button>
      <Button variant="danger" block onClick={remove}>
        <Trans>Delete form</Trans>
      </Button>
    </>
  );
}

function FieldEditor(props: {
  field: FieldDef;
  fields: FieldDef[];
  open: boolean;
  onToggle: () => void;
  onChange: (f: FieldDef) => void;
  onMove: (by: number) => void;
  onRemove: () => void;
  first: boolean;
  last: boolean;
}) {
  const { field: f, onChange } = props;
  const set = (patch: Partial<FieldDef>) => {
    const next: FieldDef = { ...f, ...patch };
    for (const k of Object.keys(next) as (keyof FieldDef)[])
      if (next[k] === undefined || next[k] === "" || next[k] === false)
        delete next[k];
    onChange(next);
  };
  const dues = useModule("dues");
  const hasDate = f.type === "date" || (f.type === "file" && !!f.fileDate);
  const group = f.oneOf;
  const others = props.fields.filter((x) => x.key !== f.key);
  const cond = f.when?.[0] ?? null;
  return (
    <section
      class="card card-body stack-sm forms-field-editor"
      aria-label={f.label}
    >
      <div class="row-gap forms-row-head">
        <span class="kicker">{typeLabels()[f.type]}</span>
        <span class="forms-field-tools">
          <Button
            size="sm"
            variant="ghost"
            icon="chevron"
            disabled={props.first}
            onClick={() => props.onMove(-1)}
            aria-label={t`Up`}
            class="forms-up"
          />
          <Button
            size="sm"
            variant="ghost"
            icon="chevron"
            disabled={props.last}
            onClick={() => props.onMove(1)}
            aria-label={t`Down`}
            class="forms-down"
          />
          <Button
            size="sm"
            variant="ghost"
            icon="trash"
            onClick={props.onRemove}
            aria-label={t`Remove field`}
          />
        </span>
      </div>
      <button
        type="button"
        class="forms-field-toggle"
        aria-expanded={props.open}
        onClick={props.onToggle}
      >
        <strong>{f.label}</strong>
        <span class="forms-field-summary small muted">
          {f.required ? <span>{t`Required to save`}</span> : null}
          {f.playRequired ? <span>{t`Needed to play`}</span> : null}
          {group ? <span>{t`Group: ${group}`}</span> : null}
          {f.when?.length ? <span>{t`Conditional`}</span> : null}
          <span class="forms-field-edit">
            {props.open ? t`Close` : t`Edit`}
          </span>
        </span>
      </button>
      {props.open ? (
        <>
          <TextField
            label={t`Question`}
            value={f.label}
            onInput={(v) => set({ label: v })}
            maxLength={200}
          />
          <TextField
            label={t`Help text (optional)`}
            hint={t`A link opens in a new tab: [Read the code of conduct](/documentos/file.pdf) or [text](https://…)`}
            value={f.help ?? ""}
            onInput={(v) => set({ help: v || undefined })}
            maxLength={500}
          />
          {f.type === "choice" || f.type === "multi" ? (
            <Field label={t`Options, one per line`}>
              {(id) => (
                <textarea
                  id={id}
                  class="textarea"
                  rows={4}
                  value={(f.options ?? []).join("\n")}
                  onInput={(e) =>
                    set({
                      options: e.currentTarget.value
                        .split("\n")
                        .map((x) => x.trim())
                        .filter(Boolean),
                    })
                  }
                />
              )}
            </Field>
          ) : null}
          {f.type === "plan" ? (
            <Notice>
              {dues
                ? t`The options and prices come from Membership fees. The answer sets the person's plan there; if they suggest another amount, it waits there for an admin.`
                : t`Players do not see this question while the membership fees are switched off.`}
            </Notice>
          ) : null}
          {f.type === "choice" || f.type === "plan" ? (
            <SwitchRow
              label={t`Offer “Other” with a text`}
              checked={!!f.otherOption}
              onChange={(v) => set({ otherOption: v || undefined })}
            />
          ) : null}
          {f.type === "file" ? (
            <Field label={t`Date with the document`}>
              {(id) => (
                <select
                  id={id}
                  class="input"
                  value={f.fileDate ?? ""}
                  onChange={(e) =>
                    set({
                      fileDate: (e.currentTarget.value ||
                        undefined) as FieldDef["fileDate"],
                      validity: e.currentTarget.value ? f.validity : undefined,
                    })
                  }
                >
                  <option value="">{t`None`}</option>
                  <option value="issued">{t`Issued on`}</option>
                  <option value="validUntil">{t`Valid until`}</option>
                </select>
              )}
            </Field>
          ) : null}
          {hasDate ? (
            <Field label={t`Valid`}>
              {(id) => (
                <select
                  id={id}
                  class="input"
                  value={f.validity ?? ""}
                  onChange={(e) =>
                    set({
                      validity: (e.currentTarget.value ||
                        undefined) as FieldDef["validity"],
                    })
                  }
                >
                  <option value="">{t`Always`}</option>
                  <option value="currentYear">{t`Only if from this year`}</option>
                  <option value="notExpired">{t`Only until the date has passed`}</option>
                </select>
              )}
            </Field>
          ) : null}
          <SwitchRow
            label={t`Required to save`}
            checked={!!f.required}
            onChange={(v) => set({ required: v || undefined })}
          />
          <SwitchRow
            label={t`Needed to play`}
            sub={t`Missing or out of date: the player is not cleared to play.`}
            checked={!!f.playRequired}
            onChange={(v) => set({ playRequired: v || undefined })}
          />
          <TextField
            label={t`One of a group (optional)`}
            hint={t`Fields with the same group name: one answer is enough, e.g. “ID” for CPF and passport.`}
            value={f.oneOf ?? ""}
            onInput={(v) => set({ oneOf: v.trim() || undefined })}
            maxLength={40}
          />
          <ConditionEditor
            cond={cond}
            others={others}
            onChange={(c) => set({ when: c ? [c] : undefined })}
          />
        </>
      ) : null}
    </section>
  );
}

function ConditionEditor({
  cond,
  others,
  onChange,
}: {
  cond: Condition | null;
  others: FieldDef[];
  onChange: (c: Condition | null) => void;
}) {
  const target = cond ? others.find((x) => x.key === cond.field) : null;
  const kind = !cond
    ? ""
    : "filled" in cond
      ? "filled"
      : "ageUnder" in cond
        ? "ageUnder"
        : "in";
  const kinds = (f: FieldDef | null | undefined) => [
    { value: "filled", label: t`is answered` },
    ...(f && ["choice", "multi", "yesno"].includes(f.type)
      ? [{ value: "in", label: t`is` }]
      : []),
    ...(f?.type === "date"
      ? [{ value: "ageUnder", label: t`is a birth date under` }]
      : []),
  ];
  const valuesOf = (f: FieldDef) =>
    f.type === "yesno" ? ["yes", "no"] : (f.options ?? []);
  const make = (field: string, k: string): Condition | null => {
    const f = others.find((x) => x.key === field);
    if (!f) return null;
    if (k === "ageUnder" && f.type === "date") return { field, ageUnder: 18 };
    if (k === "in" && ["choice", "multi", "yesno"].includes(f.type))
      return { field, in: [valuesOf(f)[0] ?? ""] };
    return { field, filled: true };
  };
  return (
    <div class="stack-sm">
      <Field label={t`Only when (optional)`}>
        {(id) => (
          <select
            id={id}
            class="input"
            value={cond?.field ?? ""}
            onChange={(e) =>
              onChange(
                e.currentTarget.value
                  ? make(e.currentTarget.value, kind || "filled")
                  : null,
              )
            }
          >
            <option value="">{t`Always`}</option>
            {others.map((x) => (
              <option key={x.key} value={x.key}>
                {x.label}
              </option>
            ))}
          </select>
        )}
      </Field>
      {cond && target ? (
        <div class="row-gap forms-condition">
          <select
            class="input"
            aria-label={t`Condition`}
            value={kind}
            onChange={(e) => onChange(make(cond.field, e.currentTarget.value))}
          >
            {kinds(target).map((k) => (
              <option key={k.value} value={k.value}>
                {k.label}
              </option>
            ))}
          </select>
          {"ageUnder" in cond ? (
            <input
              class="input"
              type="number"
              min={1}
              max={120}
              aria-label={t`Years`}
              value={cond.ageUnder}
              onInput={(e) =>
                onChange({
                  field: cond.field,
                  ageUnder: Math.max(1, Number(e.currentTarget.value) || 18),
                })
              }
            />
          ) : null}
          {"in" in cond ? (
            <div class="chips">
              {valuesOf(target).map((v) => {
                const on = cond.in.includes(v);
                const label =
                  target.type === "yesno" ? (v === "yes" ? t`Yes` : t`No`) : v;
                return (
                  <button
                    key={v}
                    type="button"
                    class={`chip ${on ? "selected" : ""}`}
                    aria-pressed={on}
                    onClick={() => {
                      const next = on
                        ? cond.in.filter((x) => x !== v)
                        : [...cond.in, v];
                      if (next.length)
                        onChange({ field: cond.field, in: next });
                    }}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
