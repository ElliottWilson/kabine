import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useState } from "preact/hooks";
import { clockTimeIn } from "../shared/dates";
import type { AttendanceMark } from "../shared/attendance";
import type { EventSummary, MyParticipation } from "../shared/types";
import { api } from "./api";
import { longDate, nowLocal, personName, stamp, time } from "./format";
import { Icon } from "./icons";
import { useSession } from "./session";
import { refreshBadge } from "./badge";
import { currentLocale } from "./i18n";
import { invalidate } from "./store";
import { Button, Sheet, SquadPill, StatusPill, toast } from "./ui";

export const quickReasons = () => [t`School`, t`Ill`, t`Family`, t`Holiday`, t`Other sport`, t`Injured`];

function deadlinePassed(event: EventSummary): boolean {
  if (!event.deadline) return false;
  return nowLocal() >= event.deadline;
}

export function deadlineText(event: EventSummary): string {
  if (!event.deadline) return "";
  return `${longDate(event.deadline)}, ${clockTimeIn(currentLocale(), time(event.deadline))}`;
}

export function respondedByText(p: MyParticipation, selfId: number): string | null {
  if (!p.respondedBy || !p.respondedAt) return null;
  const name = p.respondedByName;
  if (p.respondedBy === "guardian") return byGuardianText(name);
  if (p.respondedBy === "self" && p.person.id !== selfId) {
    const firstName = p.person.firstName;
    return t`by ${firstName} themselves`;
  }
  if (p.respondedBy === "other") return name ? t`by ${name}` : null;
  return null;
}

/** "by Anna (parent)", without a name "by parent (parent)" as before. */
export function byGuardianText(respondedByName: string | null | undefined): string {
  const name = respondedByName ?? t`Parent`;
  return t`by ${name} (parent)`;
}

export async function sendResponse(event: EventSummary, personId: number, status: "yes" | "no", reason?: string, cantPlay?: boolean) {
  await api.post(`/events/${event.id}/responses`, { personId, status, reason, ...(cantPlay ? { cantPlay: true } : {}) });
  invalidate("/events", "/session");
}

/** "+2 not training" or "+2 not playing" (games), under the count of those taking part; empty for none. */
export function cantPlayExtra(event: Pick<EventSummary, "kind">, n: number): string {
  if (!n) return "";
  return event.kind === "game" ? t`+${n} coming, not playing` : t`+${n} coming, not training`;
}

/** "Coming, not training" or "Coming, not playing" (games) */
export function cantPlayLabel(event: Pick<EventSummary, "kind">): string {
  return event.kind === "game" ? t`Coming, not playing` : t`Coming, not training`;
}

/** Coming but can't play: an optional reason, then a yes that says so (docs/dev/decisions.md, Coming but can't play). */
export function CantPlaySheet(props: { event: EventSummary; person: MyParticipation | null; onClose: () => void }) {
  const [reason, setReason] = useState(props.person?.cantPlay ? (props.person.reason ?? "") : "");
  const { me } = useSession();
  const forOther = props.person && me && props.person.person.id !== me.person.id;
  const firstName = props.person?.person.firstName ?? "";
  const game = props.event.kind === "game";
  const label = cantPlayLabel(props.event);
  return (
    <Sheet open={!!props.person} onClose={props.onClose} title={forOther ? `${firstName}: ${label}` : label}>
      <p class="small">
        {game ? (
          <Trans>You come to the game, e.g. to help or support, but you can't play. Your coaches see it and plan without you on the pitch.</Trans>
        ) : (
          <Trans>You come to training, e.g. to help or watch, but you can't train. Your coaches see it and plan the session.</Trans>
        )}
      </p>
      <div class="field">
        <label class="field-label" for="cant-play-reason">
          <Trans>Reason (optional)</Trans>
        </label>
        <div class="chips" role="group" aria-label={t`Quick selection`}>
          {[t`Injured`, t`Ill`].map((r) => (
            <button type="button" class={`chip ${reason === r ? "selected" : ""}`} aria-pressed={reason === r ? "true" : "false"} onClick={() => setReason(r)}>
              {r}
            </button>
          ))}
        </div>
        <input id="cant-play-reason" class="input" value={reason} maxLength={200} onInput={(e) => setReason((e.target as HTMLInputElement).value)} />
        <div class="field-hint">
          <Trans>Please do not give details about illnesses, “ill” is enough. Only the coaches see the reason.</Trans>
        </div>
      </div>
      <Button
        variant="primary"
        size="lg"
        block
        onClick={async () => {
          await sendResponse(props.event, props.person!.person.id, "yes", reason.trim() || undefined, true);
          toast(t`Saved: ${label}.`);
          props.onClose();
        }}
      >
        <Trans>Save</Trans>
      </Button>
    </Sheet>
  );
}

/** Declining with a reason (required) as a bottom sheet. */
export function DeclineSheet(props: { event: EventSummary; person: MyParticipation | null; onClose: () => void }) {
  const [reason, setReason] = useState(props.person?.reason ?? "");
  const [error, setError] = useState<string | null>(null);
  // With responses required, declining after the deadline is late only after an acceptance
  const late = deadlinePassed(props.event) && (!props.person?.responseRequired || props.person.status === "yes");
  const { me } = useSession();
  const forOther = props.person && me && props.person.person.id !== me.person.id;
  const firstName = props.person?.person.firstName ?? "";
  return (
    <Sheet open={!!props.person} onClose={props.onClose} title={forOther ? t`Decline for ${firstName}` : t`Decline`}>
      {late ? (
        <div class="notice warn">
          <Icon name="alert" size={18} />
          <div>
            <Trans>The deadline for declining has passed. You can still decline, the coach will then be informed immediately.</Trans>
          </div>
        </div>
      ) : null}
      <div class="field">
        <label class="field-label" for="decline-reason">
          <Trans>Reason (required)</Trans>
        </label>
        <div class="chips" role="group" aria-label={t`Quick selection`}>
          {quickReasons().map((r) => (
            <button type="button" class={`chip ${reason === r ? "selected" : ""}`} aria-pressed={reason === r ? "true" : "false"} onClick={() => setReason(r)}>
              {r}
            </button>
          ))}
        </div>
        <input
          id="decline-reason"
          class="input"
          value={reason}
          maxLength={200}
          placeholder={t`e.g. school event`}
          aria-invalid={error ? "true" : undefined}
          onInput={(e) => {
            setReason((e.target as HTMLInputElement).value);
            setError(null);
          }}
        />
        {error ? <div class="field-error">{error}</div> : null}
        <div class="field-hint">
          <Trans>Please do not give details about illnesses, “ill” is enough. Only the coaches see the reason.</Trans>
        </div>
      </div>
      <Button
        variant="primary"
        size="lg"
        block
        onClick={async () => {
          if (!reason.trim()) {
            setError(t`Please give a short reason.`);
            return;
          }
          await sendResponse(props.event, props.person!.person.id, "no", reason.trim());
          toast(late ? t`Declined. The coach has been informed.` : t`Declined.`);
          props.onClose();
        }}
      >
        {late ? t`Decline at short notice` : t`Send decline`}
      </Button>
    </Sheet>
  );
}

/**
 * Response for one person, large (card) or compact (row). Anyone who does not
 * decline counts as accepted. Accepting therefore only exists to withdraw a
 * decline, and for stand-ins and the permanently absent.
 */
export function ResponseButtons(props: { event: EventSummary; p: MyParticipation; onDecline: (p: MyParticipation) => void; compact?: boolean }) {
  const { event, p } = props;
  const { me } = useSession();
  // Registration per family: no yes/no per person, the family registers on the event page (src/special-attendance.tsx)
  if (!p.participant || event.familyAttendance) return null;
  const isSelf = me?.person.id === p.person.id;
  const status = p.status;
  const hint = !p.canAccept && !p.canDecline ? p.blockedReason : null;
  if (hint) return <p class="small muted">{hint}</p>;
  const size = props.compact ? "sm" : "md";
  // Optional training: joining is voluntary, withdrawing needs no reason
  if (p.optional) {
    return (
      <div class="stack-sm">
        <div class="btn-row">
          {status === "yes" ? (
            <Button
              size={size}
              disabled={!p.canDecline}
              onClick={async () => {
                await sendResponse(event, p.person.id, "no");
                const name = p.person.firstName;
                toast(isSelf ? t`You did not say yes.` : t`${name} did not say yes.`);
              }}
            >
              {isSelf ? t`Not joining after all` : t`Withdraw`}
            </Button>
          ) : (
            <Button
              variant="primary"
              size={size}
              icon="check"
              disabled={!p.canAccept}
              onClick={async () => {
                await sendResponse(event, p.person.id, "yes");
                toast(t`Accepted.`);
              }}
            >
              {isSelf ? t`I'll join` : t`Join`}
            </Button>
          )}
        </div>
        {/* Special event with optional attendance: the notice is at the top of the event already */}
        {event.kind === "training" ? (
          <p class="small muted">
            <Trans>Optional training: accept if you want to join. Nobody counts as missing.</Trans>
          </p>
        ) : null}
      </div>
    );
  }
  // Coming but can't play: back to a plain yes ("can play after all") instead of accepting
  const showAccept = status !== "yes" || p.cantPlay;
  const acceptLabel = p.cantPlay
    ? event.kind === "game"
      ? t`Can play after all`
      : t`Can train after all`
    : status === "no"
      ? isSelf
        ? t`I'm in after all`
        : t`Accept again`
      : status === "standing"
        ? t`Back in`
        : isSelf
          ? t`I'm in`
          : t`Accept`;
  const restricted = isSelf && me?.hasGuardians && !p.blockedReason && ((showAccept && !p.canAccept) || !p.canDecline);
  return (
    <div class="stack-sm">
      <div class="btn-row">
        {showAccept ? (
          <Button
            variant="primary"
            size={size}
            icon="check"
            disabled={!p.canAccept}
            onClick={async () => {
              await sendResponse(event, p.person.id, "yes");
              toast(t`Accepted.`);
            }}
          >
            {acceptLabel}
          </Button>
        ) : null}
        <Button variant={status === "no" ? "secondary" : "danger"} size={size} disabled={!p.canDecline} onClick={() => props.onDecline(p)}>
          {status === "no" ? t`Change reason` : t`Decline`}
        </Button>
      </div>
      {/* Its own line under yes and no: three buttons in a row leave too little room for the label */}
      {p.canSayCantPlay ? <CantPlayButton event={event} p={p} size={size} /> : null}
      {restricted ? (
        <p class="small muted">{!p.canDecline ? <Trans>Your parents take care of declining.</Trans> : <Trans>Your parents take care of withdrawing declines.</Trans>}</p>
      ) : null}
    </div>
  );
}

/** Opens the "can't play" sheet; with "can't play" already given, it changes the reason. */
function CantPlayButton(props: { event: EventSummary; p: MyParticipation; size: "sm" | "md" }) {
  const [open, setOpen] = useState(false);
  const { event, p } = props;
  return (
    <>
      <Button block size={props.size} disabled={!p.canAccept} onClick={() => setOpen(true)}>
        {p.cantPlay ? t`Change reason` : cantPlayLabel(event)}
      </Button>
      {open ? <CantPlaySheet event={event} person={p} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

export function HelpRequestCard(props: { event: EventSummary; p: MyParticipation }) {
  const help = props.p.helpRequest!;
  const { me } = useSession();
  const forOther = me && props.p.person.id !== me.person.id;
  const team = help.teamName;
  const name = props.p.person.firstName;
  if (help.status !== "open") {
    return (
      <p class="small muted">
        {help.status === "accepted" ? (
          <Trans>Help request from {team}: accepted</Trans>
        ) : help.status === "declined" ? (
          <Trans>Help request from {team}: turned down</Trans>
        ) : (
          <Trans>Help request from {team}: withdrawn</Trans>
        )}
      </p>
    );
  }
  return (
    <div class="notice yellow" style={{ flexDirection: "column", gap: "10px" }}>
      <div>
        {forOther ? (
          <Trans>
            <strong>Help request:</strong> {team} asks whether {name} can help out at this game.
          </Trans>
        ) : (
          <Trans>
            <strong>Help request:</strong> {team} asks whether you can help out at this game.
          </Trans>
        )}
      </div>
      {help.canAnswer ? (
        <div class="btn-row" style={{ width: "100%" }}>
          <Button
            variant="primary"
            size="sm"
            onClick={async () => {
              await api.post(`/help-requests/${help.id}/answer`, { accept: true });
              refreshBadge();
              invalidate("/events");
              toast(t`Accepted. Thanks for helping out!`);
            }}
          >
            <Trans>I'll help out</Trans>
          </Button>
          <Button
            size="sm"
            onClick={async () => {
              await api.post(`/help-requests/${help.id}/answer`, { accept: false });
              refreshBadge();
              invalidate("/events");
              toast(t`Turned down.`);
            }}
          >
            <Trans>Not this time</Trans>
          </Button>
        </div>
      ) : (
        <p class="small">
          <Trans>Your parents take care of this.</Trans>
        </p>
      )}
    </div>
  );
}

/** One row per person (parents with several children). */
export function PersonResponseRow(props: { event: EventSummary; p: MyParticipation; onDecline: (p: MyParticipation) => void }) {
  const { me } = useSession();
  const { p, event } = props;
  const by = respondedByText(p, me?.person.id ?? 0);
  const reason = p.reason;
  return (
    <div class="stack-sm" style={{ paddingTop: "4px" }}>
      <div class="row-gap" style={{ justifyContent: "space-between" }}>
        <strong>{me?.person.id === p.person.id ? t`You` : personName(p.person)}</strong>
        <span class="row-gap" style={{ gap: "6px" }}>
          <StatusPill status={p.status} late={p.isLate} nominated={p.nominated} game={event.kind === "game"} optional={p.optional} cantPlay={p.cantPlay ? event.kind : undefined} />
          <SquadPill allPlayers={!!event.game?.allPlayers} published={!!event.game?.squadPublished} participant={p.participant} nominated={p.nominated} status={p.status} />
        </span>
      </div>
      <AttendanceBadge mark={p.attendance} />
      {p.helpRequest ? <HelpRequestCard event={event} p={p} /> : null}
      {event.kind === "game" && !p.participant && !p.helpRequest ? (
        <p class="small muted">
          <Trans>Not nominated for this game.</Trans>
        </p>
      ) : null}
      <ResponseButtons event={event} p={p} onDecline={props.onDecline} compact />
      {(p.status === "no" || p.cantPlay) && reason && !p.optional ? (
        <p class="small muted">
          <Trans>Reason: “{reason}”</Trans>
        </p>
      ) : null}
      {by ? (
        <p class="small muted">
          {p.status === "yes" ? t`Accepted ${by}` : t`Declined ${by}`}
          {p.respondedAt ? `, ${stamp(p.respondedAt)}` : ""}
        </p>
      ) : null}
    </div>
  );
}

/** The coach's attendance entry after the event, where it differs from the response. */
export function AttendanceBadge({ mark }: { mark: AttendanceMark | null }) {
  if (!mark) return null;
  return (
    <span class={`badge ${mark === "unexcused" ? "warn" : "muted"}`} style={{ alignSelf: "flex-start" }}>
      {mark === "present" ? t`Was there` : mark === "excused" ? t`Excused` : t`Missed without excuse`}
    </span>
  );
}
