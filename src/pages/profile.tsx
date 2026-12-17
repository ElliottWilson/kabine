import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { clubName, useClub, useModule } from "../club";
import { MyCalendar } from "../calendar";
import type { ComponentType } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { ChannelState } from "../module-api";
import { useActiveModules } from "../modules";
import { useLocation } from "preact-iso";
import type { ChildLimits, ChildPermission, ChildPermissions, MailPrefs, NotificationTopic, PersonRef } from "../../shared/types";
import { describeLimits } from "../child-limits";
import { mailTopics } from "../../shared/modules";
import { childPermissionLabels, notificationTopicLabels } from "../../shared/types";
import { api, errorMessage } from "../api";
import { personName, stamp, joinNames } from "../format";
import { AvatarEditor, PersonAvatar } from "../avatar";
import { CodeSetup } from "../channel-setup";
import { EmailCodeForm, isEmail } from "../email";
import { Icon, type IconName } from "../icons";
import { LanguageSwitch } from "../language-switch";
import { isIos, isStandalone, registerPasskey, useMe, useSession } from "../session";
import { REACH_PATH } from "../reach-redirect";
import { invalidate, useQuery } from "../store";
import { Button, confirmDialog, copyText, ErrorBox, MiniSwitch, Notice, SavedNote, shareLink, Sheet, Spinner, SwitchRow, TextField, toast, TopBar, useDocumentTitle, useSaving } from "../ui";
import { renderSVG } from "uqr";
import { InstallHint } from "./login";
import { enablePush, pushSupported } from "../push";
import { useClubDocuments } from "./documents";

const roleLabels = (): Record<string, string> => ({
  player: t({ message: "Player", context: "role" }),
  coach: t({ message: "Coach", context: "role" }),
  helper: t({ message: "Stand-in", context: "role" }),
});

type PushState = "loading" | "unsupported" | "needs-install" | "denied" | "off" | "on";

/** Push on this device: its state and the actions to turn it on or off (PushCard, PushRow). */
function usePush() {
  const me = useMe();
  const [state, setState] = useState<PushState>("loading");

  const check = async () => {
    if (!pushSupported()) {
      setState(isIos() && !isStandalone() ? "needs-install" : "unsupported");
      return;
    }
    if (Notification.permission === "denied") {
      setState("denied");
      return;
    }
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    setState(sub ? "on" : "off");
  };

  useEffect(() => {
    void check();
  }, []);

  const enable = async () => {
    const permission = await enablePush(me.vapidPublicKey);
    if (permission !== "granted") {
      setState(permission === "denied" ? "denied" : "off");
      return;
    }
    setState("on");
    toast(t`Notifications are on.`);
  };

  const disable = async () => {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (sub) {
      await api.del("/push/subscriptions", { endpoint: sub.endpoint });
      await sub.unsubscribe();
    }
    setState("off");
    toast(t`Notifications turned off on this device.`);
  };
  return { state, enable, disable };
}

function NameSheet({ onClose }: { onClose: () => void }) {
  const me = useMe();
  const { refresh } = useSession();
  const [first, setFirst] = useState(me.person.firstName);
  const [last, setLast] = useState(me.person.lastName ?? "");
  return (
    <Sheet open onClose={onClose} title={t`Change name`}>
      <TextField label={t`First name`} value={first} onInput={setFirst} maxLength={50} autoComplete="given-name" />
      <TextField label={t`Last name`} value={last} onInput={setLast} maxLength={50} autoComplete="family-name" />
      <Button
        variant="primary"
        size="lg"
        block
        disabled={!first.trim()}
        onClick={async () => {
          await api.patch(`/persons/${me.person.id}`, { firstName: first.trim(), lastName: last.trim() || null });
          await refresh();
          toast(t`Saved.`);
          onClose();
        }}
      >
        <Trans>Save</Trans>
      </Button>
    </Sheet>
  );
}

/** Admin who is also a coach or a parent: suspend admin rights and work as such (applies to all devices). */
function AdminModeSwitch({ coachMode, coach }: { coachMode: boolean; coach: boolean }) {
  const { refresh } = useSession();
  const { route } = useLocation();
  return (
    <ul class="list" aria-label={t`View`}>
      <li>
        <SwitchRow
          label={t`Work as admin`}
          info="adminMode"
          checked={!coachMode}
          onChange={async (admin) => {
            await api.put("/profile/admin-mode", { coachMode: !admin });
            invalidate("/");
            await refresh();
            toast(admin ? t`Admin view on.` : coach ? t`You are now working as a coach.` : t`You now see the app like other parents.`);
            route("/profil", true);
          }}
        />
      </li>
    </ul>
  );
}

export function ProfilePage() {
  useDocumentTitle(t`Profile`);
  const me = useMe();
  // Pages of the switched-on modules (modules/<id>/app, profileMenu), e.g. the own polls
  const moduleLinks = useActiveModules().flatMap((m) => m.profileMenu?.(me) ?? []);
  const { logout } = useSession();
  const { route } = useLocation();
  const [nameOpen, setNameOpen] = useState(false);
  const documents = useClubDocuments();
  const roles = roleLabels();
  const children = joinNames(me.children.map((c) => c.firstName));
  return (
    <main class="page">
      <header class="hero hero-avatar">
        <PersonAvatar personId={me.person.id} name={me.person.firstName} size={56} />
        <div class="kicker">
          <Trans>Profile</Trans>
        </div>
        <h1>{personName(me.person)}</h1>
        <div class="hero-sub">
          {[
            ...me.memberships.map((m) => {
              const name = m.name;
              if (!me.groupIds.includes(m.id)) return `${roles[m.role]} ${name}`;
              return m.role === "coach" ? t`In charge of ${name}` : t`Member of ${name}`;
            }),
            ...(me.children.length ? [t`Parent of ${children}`] : []),
            ...(me.isAdmin ? [t`Admin`] : []),
          ].join(" · ") || t`Member`}
        </div>
      </header>
      <div class="content">
        {/* Admins and coaches have no Help tab (Administration or Team instead): help and feedback first here */}
        {me.isAdmin || me.manageableTeams.length ? (
          <ul class="list">
            <li>
              <a class="list-row" href="/hilfe">
                <Icon name="info" size={22} />
                <span class="main">
                  <span class="title">
                    <Trans>Help and feedback</Trans>
                  </span>
                  <span class="sub">
                    <Trans>FAQ, guides, feedback on the app</Trans>
                  </span>
                </span>
                <Icon name="chevron" size={18} />
              </a>
            </li>
          </ul>
        ) : null}

        {me.parentsInCharge ? (
          <Notice>
            <Trans>Your parents are linked to your access. They decide what you can do yourself in the app.</Trans>
          </Notice>
        ) : null}

        <AvatarEditor personId={me.person.id} name={personName(me.person)} view="self" />

        {me.adminSwitch ? <AdminModeSwitch coachMode={me.adminSwitch.coachMode} coach={me.memberships.some((m) => m.role === "coach")} /> : null}

        {me.children.length ? (
          <section class="stack-sm" aria-label={t`My children`}>
            <h2 class="section-title">
              <Trans>My children</Trans>
            </h2>
            <ul class="list">
              {me.children.map((c) => (
                <li>
                  <a class="list-row" href={`/profil/kind/${c.id}`}>
                    <PersonAvatar personId={c.id} name={c.firstName} />
                    <span class="main">
                      <span class="title">{personName(c)}</span>
                      <span class="sub">
                        {c.teams
                          .map((team) => {
                            const teamName = team.name;
                            return team.parentsEnabled ? teamName : t`${teamName} (without parents)`;
                          })
                          .join(", ") || t`not in a team`}
                        {" · "}
                        {c.parentsInCharge ? t`Profile picture, permissions and notifications` : t`Profile picture`}
                      </span>
                    </span>
                    <Icon name="chevron" size={18} />
                  </a>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {me.memberships.some((m) => m.role === "player") ? (
          <ul class="list">
            <li>
              <a class="list-row" href="/profil/statistik">
                <Icon name="chart" size={22} />
                <span class="main">
                  <span class="title">
                    <Trans>My statistics</Trans>
                  </span>
                  <span class="sub">
                    <Trans>Training, games and helper duties</Trans>
                  </span>
                </span>
                <Icon name="chevron" size={18} />
              </a>
            </li>
          </ul>
        ) : null}

        {moduleLinks.length ? (
          <ul class="list">
            {moduleLinks.map((item) => (
              <li>
                <a class="list-row" href={item.href}>
                  <Icon name={item.icon} size={22} />
                  <span class="main">
                    <span class="title">{item.title}</span>
                    <span class="sub">{item.sub}</span>
                  </span>
                  <Icon name="chevron" size={18} />
                </a>
              </li>
            ))}
          </ul>
        ) : null}

        {me.helperTeams.length ? <SkillSwitches /> : null}

        <ul class="list">
          <li>
            <a class="list-row" href="/profil/benachrichtigungen">
              <Icon name="bell" size={22} />
              <span class="main">
                <span class="title">
                  <Trans>Notifications</Trans>
                </span>
                <span class="sub">
                  <Trans>How and what you get: push, e-mail and more</Trans>
                </span>
              </span>
              <Icon name="chevron" size={18} />
            </a>
          </li>
          <li>
            <a class="list-row" href="/profil/kalender">
              <Icon name="calendar" size={22} />
              <span class="main">
                <span class="title">
                  <Trans>My events in the calendar</Trans>
                </span>
                <span class="sub">
                  <Trans>Subscribe to your events in the calendar app of your phone.</Trans>
                </span>
              </span>
              <Icon name="chevron" size={18} />
            </a>
          </li>
          {documents?.length ? (
            <li>
              <a class="list-row" href="/profil/dokumente">
                <Icon name="download" size={22} />
                <span class="main">
                  <span class="title">
                    <Trans>Club documents</Trans>
                  </span>
                  <span class="sub">{documents.map((d) => d.title).join(", ")}</span>
                </span>
                <Icon name="chevron" size={18} />
              </a>
            </li>
          ) : null}
        </ul>

        <ul class="list">
          <li>
            <a class="list-row" href="/profil/geraete">
              <Icon name="key" size={22} />
              <span class="main">
                <span class="title">
                  <Trans>Passkeys and devices</Trans>
                </span>
                <span class="sub">
                  <Trans>Sign-in by passkey or e-mail, devices</Trans>
                </span>
              </span>
              <Icon name="chevron" size={18} />
            </a>
          </li>
          <li>
            {me.isAdmin || me.adminSwitch ? (
              <button type="button" class="list-row" onClick={() => setNameOpen(true)}>
                <Icon name="edit" size={22} />
                <span class="main">
                  <span class="title">
                    <Trans>Change name</Trans>
                  </span>
                </span>
              </button>
            ) : (
              <div class="list-row">
                <Icon name="edit" size={22} />
                <span class="main">
                  <span class="title">{personName(me.person)}</span>
                  <span class="sub">
                    <Trans>Name wrong? Tell your coach or an admin.</Trans>
                  </span>
                </span>
              </div>
            )}
          </li>
          <li>
            <a class="list-row" href="/datenschutz">
              <Icon name="shield" size={22} />
              <span class="main">
                <span class="title">
                  <Trans>Privacy and sources</Trans>
                </span>
              </span>
              <Icon name="chevron" size={18} />
            </a>
          </li>
        </ul>
        <section class="card card-pad" aria-label={t`Language`}>
          <LanguageSwitch />
        </section>
        <InstallHint />
        <Button
          variant="ghost"
          icon="logout"
          onClick={async () => {
            if (!(await confirmDialog({ title: t`Sign out?`, message: t`You can sign in again with your passkey at any time.`, confirmLabel: t`Sign out` }))) return;
            await logout();
            // After the next sign-in, things start with the events
            route("/", true);
          }}
        >
          <Trans>Sign out</Trans>
        </Button>
      </div>
      {nameOpen ? <NameSheet onClose={() => setNameOpen(false)} /> : null}
    </main>
  );
}

interface PermissionsResponse {
  permissions: ChildPermissions;
  parentsInCharge: boolean;
  labels: Record<ChildPermission, string>;
  childHasAccount: boolean;
  /** At least one team of the child allows an own access (children in the app). */
  childAccountAllowed: boolean;
  limitedTeams: { name: string; limits: ChildLimits }[];
  guardians: { firstName: string; lastName: string | null; hasAccount: boolean }[];
  log: { permission: ChildPermission; value: boolean; at: string; byName: string }[];
}

/** Parents set up their child's access, or create a link for a new passkey after a phone change. */
function ChildAccessCard({ child, hasAccount }: { child: PersonRef; hasAccount: boolean }) {
  const [link, setLink] = useState<{ url: string; expiresAt: string } | null>(null);
  const firstName = child.firstName;
  const label = hasAccount ? t`Link for a new passkey` : t`Set up access for ${firstName}`;
  return (
    <section class="card card-body stack-sm" aria-label={t`Child's access`}>
      <h2 class="section-title" style={{ margin: 0 }}>
        <Trans>Access for {firstName}</Trans>
      </h2>
      <p class="small muted">
        {hasAccount
          ? t`New phone? With this link ${firstName} sets up a new passkey. The previous one stays valid.`
          : t`${firstName} gets their own access with a passkey. Only give the link to ${firstName} or open it directly on their phone.`}
      </p>
      {link ? (
        <>
          <div class="url-box">{link.url}</div>
          <div class="btn-row">
            <Button icon="copy" onClick={() => copyText(link.url, t`Link copied.`)}>
              <Trans>Copy</Trans>
            </Button>
            <Button
              icon="share"
              onClick={() => {
                const club = clubName();
                void shareLink(t`Access for ${firstName}`, t`Your access to the ${club} app`, link.url);
              }}
            >
              <Trans>Share</Trans>
            </Button>
          </div>
          <div class="qr" role="img" aria-label={t`QR code of the link`} dangerouslySetInnerHTML={{ __html: renderSVG(link.url, { border: 1 }) }} />
          <p class="small muted">
            <Trans>Valid for 7 days, can be used once.</Trans>
          </p>
        </>
      ) : (
        <Button
          variant="primary"
          icon="key"
          onClick={async () => {
            setLink(await api.post<{ url: string; expiresAt: string }>(`/persons/${child.id}/personal-link`, {}));
          }}
        >
          {label}
        </Button>
      )}
    </section>
  );
}

export function ChildPage({ id }: { id: string }) {
  const me = useMe();
  const child = me.children.find((c) => String(c.id) === id);
  useDocumentTitle(child ? child.firstName : t`Child`);
  const { data, error, reload, mutate } = useQuery<PermissionsResponse>(child ? `/children/${id}/permissions` : null);
  if (!child) {
    return (
      <main class="page">
        <TopBar title={t`Child`} back="/profil" />
        <div class="content">
          <Notice kind="warn">
            <Trans>This child is not linked to your access.</Trans>
          </Notice>
        </div>
      </main>
    );
  }
  const firstName = child.firstName;
  const permissionLabels = childPermissionLabels();
  const guardians = (data?.guardians ?? [])
    .map((g) => {
      const name = personName(g);
      return g.hasAccount ? name : t`${name} (no access)`;
    })
    .join(", ");
  return (
    <main class="page">
      <TopBar title={personName(child)} kicker={t`Profile picture and permissions`} back="/profil" />
      <div class="content">
        {error ? <ErrorBox error={error} onRetry={reload} /> : null}
        <AvatarEditor personId={child.id} name={personName(child)} view="guardian" />
        {child.teams.some((tm) => tm.parentsEnabled) ? (
          <ul class="list">
            <li>
              <a class="list-row" href={`/profil/statistik?person=${child.id}`}>
                <Icon name="chart" size={22} />
                <span class="main">
                  <span class="title">
                    <Trans>Statistics of {firstName}</Trans>
                  </span>
                  <span class="sub">
                    <Trans>Training, games and your family's helper duties</Trans>
                  </span>
                </span>
                <Icon name="chevron" size={18} />
              </a>
            </li>
          </ul>
        ) : null}
        {!data ? <Spinner /> : null}
        {data && !data.parentsInCharge ? (
          <Notice>
            <Trans>
              No parents are involved in the teams of {firstName}. {firstName} accepts and declines on their own and is alone in the chat. So there are no
              permissions or notifications for {firstName}.
            </Trans>
          </Notice>
        ) : null}
        {data?.parentsInCharge && data.limitedTeams.length ? (
          <Notice>
            {data.limitedTeams.map((team, i) => (
              <span>
                {i ? " " : ""}
                <strong>{team.name}:</strong> {describeLimits(team.limits, firstName)}.
              </span>
            ))}{" "}
            <Trans>The club and the coaches set this per age group and team; the permissions below apply in addition.</Trans>
          </Notice>
        ) : null}
        {data?.parentsInCharge && !data.childAccountAllowed && !data.childHasAccount ? null : data?.parentsInCharge ? (
          <>
            <Notice>
              {data.childHasAccount
                ? t`${firstName} has their own access. Here you decide what ${firstName} may do on their own. You can always accept and decline for ${firstName}.`
                : t`${firstName} has no access of their own yet. The permissions apply as soon as ${firstName} gets one.`}
            </Notice>
            {data.childAccountAllowed ? <ChildAccessCard child={child} hasAccount={data.childHasAccount} /> : null}
            <ul class="list" aria-label={t`Permissions`}>
              {(Object.keys(permissionLabels) as ChildPermission[]).map((perm) => (
                <li>
                  <SwitchRow
                    label={permissionLabels[perm]}
                    checked={data.permissions[perm]}
                    onChange={async (value) => {
                      const res = await api.put<{ permissions: ChildPermissions }>(`/children/${id}/permissions`, { permission: perm, value });
                      mutate({ ...data, permissions: res.permissions });
                      toast(t`The other parent will be notified.`);
                      void reload();
                    }}
                  />
                </li>
              ))}
            </ul>
            <p class="small muted">
              <Trans>Linked parents: {guardians}. Each parent can change the permissions.</Trans>
            </p>
            {data.log.length ? (
              <section class="stack-sm" aria-label={t`Changes`}>
                <h2 class="section-title">
                  <Trans>Recent changes</Trans>
                </h2>
                <ul class="list">
                  {data.log.map((l) => (
                    <li class="list-row">
                      <span class="main">
                        <span>
                          {permissionLabels[l.permission]}: <strong>{l.value ? t`allowed` : t`off`}</strong>
                        </span>
                        <span class="sub">
                          {l.byName}, {stamp(l.at)}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
            <a class="btn" href="/profil/benachrichtigungen">
              <Trans>Notifications for {firstName}</Trans>
            </a>
          </>
        ) : null}
      </div>
    </main>
  );
}

interface NotificationSettings {
  /** Topics that stay on (club setting notificationsRequired) */
  required: NotificationTopic[];
  persons: { person: PersonRef; self: boolean; topics: Partial<Record<NotificationTopic, boolean>> }[];
}

// How the club reaches the person ------------------------------------------------------------------------------------

interface Channel {
  key: string;
  name: string;
  icon: IconName;
  /** null: not offered (still loading, or the club has not set it up) */
  state: ChannelState | null;
  Setup?: ComponentType<{ onDone: () => void }>;
}

function usePushChannel(): ChannelState | null {
  const { state, enable, disable } = usePush();
  if (state === "loading") return null;
  const detail =
    state === "on"
      ? t`On for this device`
      : state === "denied"
        ? t`Blocked in the settings of your device`
        : state === "needs-install"
          ? t`On the iPhone, add the app to the Home Screen first`
          : state === "unsupported"
            ? t`This browser does not support it`
            : t`Off for this device`;
  return { ready: true, on: state === "on", detail, setOn: (on) => (on ? enable() : disable()), topics: null, disabled: state !== "on" && state !== "off" };
}

/** E-mail: on means "Also by e-mail" (reminders to respond and squads next to push); off, only without push. */
function useEmailChannel(): ChannelState | null {
  const { notificationsRequired } = useClub();
  const { data, mutate } = useQuery<MailPrefs>("/me/notifications/mail");
  if (!data?.clubSends) return null;
  const address = data.address ?? "";
  return {
    ready: data.confirmed,
    on: data.confirmed && data.also,
    // Without push on any device the messages come by e-mail, switched on or not (worker/domain/notify.ts)
    arrives: data.confirmed && (data.also || data.noPush),
    detail: !data.confirmed ? t`Not set up` : data.also ? address : t`${address} · only when no device gets push`,
    setOn: async (also) => {
      await api.put("/me/notifications/mail", { also });
      mutate({ ...data, also });
    },
    topics: [...mailTopics(notificationsRequired)] as NotificationTopic[],
  };
}

/** Push, e-mail and the channels of switched-on modules (app hook channel), in this order. */
function useChannels(): Channel[] {
  const push = usePushChannel();
  const email = useEmailChannel();
  // The modules do not change while the page is open, so their hooks run in the same order every time
  const fromModules = useActiveModules().flatMap((m) =>
    m.channel ? [{ key: m.manifest.id, name: m.channel.name(), icon: m.channel.icon, state: m.channel.useChannel(), Setup: m.channel.setup }] : [],
  );
  return [
    { key: "push", name: t`Push`, icon: "bell", state: push },
    { key: "email", name: t`E-mail`, icon: "mail", state: email, Setup: EmailSetup },
    ...fromModules,
  ];
}

/** Adding and confirming the e-mail address in the sheet; once confirmed, e-mails are switched on. */
function EmailSetup({ onDone }: { onDone: () => void }) {
  const { data } = useQuery<Security>("/me/security");
  // While the club wants everyone reachable, e-mail carries changes to trainings and payments too
  const { notificationsRequired } = useClub();
  // The code request of the last "Send code", for confirming
  const request = useRef<string | null>(null);
  if (!data) return <Spinner />;
  const done = () => {
    invalidate("/me/notifications/mail", "/me/security");
    onDone();
  };
  return (
    <CodeSetup
      intro={
        notificationsRequired
          ? t`The club's messages by e-mail too: new, changed and cancelled events, reminders, squads and whatever needs you. The address also lets you sign in with a code.`
          : t`Reminders to respond and squads by e-mail too. The address also lets you sign in with a code.`
      }
      fieldLabel={t`E-mail address`}
      type="email"
      current={data.email}
      confirmed={data.emailVerified}
      consentLabel={
        notificationsRequired
          ? t`I agree to get the club's messages by e-mail at this address. I can remove the address here at any time.`
          : t`I agree to get reminders and squads from the club by e-mail at this address. I can switch it off here at any time.`
      }
      hint={t`Neither coaches nor admins see the address.`}
      valid={isEmail}
      send={async (value) => {
        const email = value.toLowerCase();
        const res = await api.put<{ verified: boolean; requestId?: string }>("/me/email", { email });
        if (res.verified) {
          // The confirmed address already: e-mails on, nothing to confirm
          await api.put("/me/notifications/mail", { also: true });
          return "unchanged";
        }
        request.current = res.requestId ?? null;
        return { sentTo: email };
      }}
      confirm={async (code) => {
        const res = await api.post<{ ok: true } | { choose: unknown }>("/auth/email/verify", { requestId: request.current, code });
        if ("choose" in res) throw new Error(t`This code belongs to another access. Please ask for a new code.`);
        // Confirmed for getting e-mails: switch them on
        await api.put("/me/notifications/mail", { also: true });
      }}
      remove={() => api.del("/me/email")}
      removeTitle={t`Remove the e-mail address?`}
      removeMessage={t`No more e-mails from the club, and no sign-in by e-mail code.`}
      onDone={done}
    />
  );
}

/**
 * One row per channel, all alike: icon, name, state, switch. Tapping a row with a setup (e-mail, WhatsApp) opens it to
 * add or change the address or number; switching on one that is not set up opens it too.
 */
function ChannelRows({ channels }: { channels: Channel[] }) {
  const [setting, setSetting] = useState<Channel | null>(null);
  const shown = channels.filter((c) => c.state);
  return (
    <>
      <ul class="list">
        {shown.map((c) => {
          const s = c.state!;
          // Afterwards: is the person still missing a way? (club setting notificationsRequired)
          const toggle = (on: boolean) => (on && !s.ready && c.Setup ? setSetting(c) : s.setOn(on).finally(() => invalidate(REACH_PATH, "/me/notifications/mail")));
          const name = c.name;
          return (
            <li key={c.key} class="channel-row">
              <button
                type="button"
                class="list-row"
                aria-label={c.Setup ? t`${name}: change` : undefined}
                disabled={!c.Setup && s.disabled}
                onClick={() => (c.Setup ? setSetting(c) : void Promise.resolve(toggle(!s.on)).catch((err) => toast(errorMessage(err), "error")))}
              >
                <Icon name={c.icon} size={22} />
                <span class="main">
                  <span class="title">{name}</span>
                  <span class="sub">{s.detail}</span>
                </span>
              </button>
              <MiniSwitch label={name} checked={s.on} disabled={s.disabled} onChange={toggle} />
            </li>
          );
        })}
      </ul>
      {setting?.Setup ? (
        <Sheet open title={setting.name} onClose={() => setSetting(null)}>
          <setting.Setup
            onDone={() => {
              setSetting(null);
              invalidate(REACH_PATH);
            }}
          />
        </Sheet>
      ) : null}
    </>
  );
}

/** Topics as rows, channels as columns: ✓ where the topic arrives that way, and a switch per topic. */
function TopicTable(props: {
  topics: Partial<Record<NotificationTopic, boolean>>;
  required: NotificationTopic[];
  channels: Channel[];
  onToggle: (topic: NotificationTopic, on: boolean) => Promise<unknown>;
}) {
  const labels = notificationTopicLabels();
  const shown = props.channels.filter((c) => c.state);
  return (
    <div class="card topic-table-wrap">
      <table class="topic-table">
        <thead>
          <tr>
            <th scope="col" class="topic">
              <Trans>Topic</Trans>
            </th>
            {shown.map((c) => (
              <th scope="col" class="ch" title={c.name}>
                <Icon name={c.icon} size={18} />
                <span class="sr-only">{c.name}</span>
              </th>
            ))}
            <th scope="col" class="ch sw">
              <span class="sr-only">
                <Trans>On</Trans>
              </span>
            </th>
          </tr>
        </thead>
        <tbody>
          {(Object.keys(props.topics) as NotificationTopic[]).map((topic) => {
            const enabled = props.topics[topic] ?? true;
            return (
              <tr class={enabled ? undefined : "off"}>
                <th scope="row">{labels[topic]}</th>
                {shown.map((c) => {
                  const s = c.state!;
                  const arrives = enabled && (s.arrives ?? s.on) && (s.topics === null || s.topics.includes(topic));
                  return (
                    <td class="ch">
                      {arrives ? <Icon name="check" size={16} stroke={3} /> : <span class="dash" aria-hidden="true">–</span>}
                      <span class="sr-only">{arrives ? t`yes` : t`no`}</span>
                    </td>
                  );
                })}
                <td class="ch sw">
                  {props.required.includes(topic) ? (
                    <span class="small muted">{t({ message: "always", context: "notification topic" })}</span>
                  ) : (
                    <MiniSwitch label={labels[topic]} checked={enabled} onChange={(on) => props.onToggle(topic, on)} />
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/**
 * How and what the club sends: the channels on top, then the topics as a table per person (own and the children's).
 * The same on Profile → Notifications and on "How the club reaches you" after joining.
 */
export function NotificationSettingsBody() {
  const me = useMe();
  const { data, error, reload, mutate } = useQuery<NotificationSettings>("/me/notifications");
  const channels = useChannels();
  const single = data?.persons.length === 1;
  return (
    <>
      <section class="stack-sm" aria-label={t`How you get them`}>
        <h2 class="section-title">
          <Trans>How you get them</Trans>
        </h2>
        <ChannelRows channels={channels} />
      </section>
      {error ? <ErrorBox error={error} onRetry={reload} /> : null}
      {!data && !error ? <Spinner /> : null}
      {data?.persons.map((p) => {
        const firstName = p.person.firstName;
        const heading = single ? t`What do you want to hear about?` : p.self ? t`For me` : t`For ${firstName}`;
        return (
          <section class="stack-sm" aria-label={heading}>
            <h2 class="section-title">{heading}</h2>
            <TopicTable
              topics={p.topics}
              required={data.required}
              channels={channels}
              onToggle={async (topic, enabled) => {
                await api.put("/me/notifications", { personId: p.person.id, topic, enabled });
                mutate({ ...data, persons: data.persons.map((x) => (x.person.id === p.person.id ? { ...x, topics: { ...x.topics, [topic]: enabled } } : x)) });
              }}
            />
          </section>
        );
      })}
      {data ? (
        <p class="small muted">
          <Trans>✓ means you get it that way. A topic switched off arrives nowhere. The topics apply to all your devices.</Trans>
          {data.required.length ? (
            <>
              {" "}
              <Trans>Topics marked “always” stay on, so nobody in the club misses them.</Trans>
            </>
          ) : null}
        </p>
      ) : null}
      {me.helperTeams.length || me.referee ? <HelperPrefs /> : null}
    </>
  );
}

export function NotificationsPage() {
  useDocumentTitle(t`Notifications`);
  return (
    <main class="page">
      <TopBar title={t`Notifications`} kicker={t`Settings`} back="/profil" />
      <div class="content">
        <NotificationSettingsBody />
      </div>
    </main>
  );
}

type DutyTopic = "duty_remind_3d" | "duty_remind_1d" | "duty_open" | "duty_coach_open" | "duty_referee_open";
const dutyTopicLabels = (): Record<DutyTopic, string> => ({
  duty_remind_3d: t`Reminder 3 days before my duty`,
  duty_remind_1d: t`Reminder 1 day before`,
  duty_open: t`Helpers needed in my teams`,
  duty_coach_open: t`Open slots (coaches and admins)`,
  duty_referee_open: t`Needed for a duty I am approved for (e.g. youth referee)`,
});

interface DutyPrefs {
  skills: { dutyTypeId: number; code: string | null; name: string; on: boolean }[];
  /** Approved by an admin (oneself or a child): information only */
  approved?: { dutyTypeId: number; name: string; child: string | null }[];
  channels: Record<DutyTopic, { push: boolean; mail: boolean; sms: boolean }>;
  mailAddressVerified: boolean;
  smsAvailable?: boolean;
}

/** Helper plan "I can do this": the helper plan only offers duties that need prior knowledge after consent. */
function SkillSwitches() {
  const { data, mutate } = useQuery<DutyPrefs>("/profile/duty-prefs");
  if (!data?.skills.length && !data?.approved?.length) return null;
  // Timekeeper and scorer are the same qualification: one switch, internally two consents
  const table = data.skills.filter((sk) => ["timekeeper", "scorer", "zeitnehmer", "sekretaer"].includes(sk.code ?? ""));
  const rows = [
    ...(table.length ? [{ label: joinNames(table.map((sk) => sk.name)), items: table }] : []),
    ...data.skills.filter((sk) => !table.includes(sk)).map((sk) => ({ label: sk.name, items: [sk] })),
  ];
  return (
    <section class="stack-sm" aria-label={t`I can do this`}>
      <h2 class="section-title">
        <Trans>I can do this</Trans>
      </h2>
      {data.approved?.length ? (
        <ul class="list" aria-label={t`Approved by an admin`}>
          {data.approved.map((a) => {
            const duty = a.name;
            const child = a.child;
            return (
              <li class="list-row">
                <Icon name="check" size={18} />
                <span class="main">
                  <span class="title">{child ? t`${duty} (${child})` : duty}</span>
                  <span class="sub">
                    <Trans>Approved by an admin</Trans>
                  </span>
                </span>
              </li>
            );
          })}
        </ul>
      ) : null}
      <ul class="list">
        {rows.map((row) => (
          <li>
            <SwitchRow
              label={row.label}
              checked={row.items.every((sk) => sk.on)}
              onChange={async (on) => {
                const ids = row.items.map((sk) => sk.dutyTypeId);
                await api.put("/profile/duty-prefs", { skills: ids.map((dutyTypeId) => ({ dutyTypeId, on })) });
                mutate({ ...data, skills: data.skills.map((x) => (ids.includes(x.dutyTypeId) ? { ...x, on } : x)) });
                invalidate("/duties");
              }}
            />
          </li>
        ))}
      </ul>
      {rows.length ? (
        <p class="small muted">
          <Trans>These duties need prior knowledge. The helper plan only offers them to you if you turn them on here.</Trans>
        </p>
      ) : null}
    </section>
  );
}

/** Helper plan: push and/or mail per notification. */
function HelperPrefs() {
  const me = useMe();
  const { data, mutate } = useQuery<DutyPrefs>("/profile/duty-prefs");
  const saving = useSaving();
  if (!data) return <Spinner />;
  const showCoach = me.isAdmin || me.manageableTeams.length > 0;
  const labels = dutyTopicLabels();
  const topics = (Object.keys(labels) as DutyTopic[]).filter(
    (topic) => (topic !== "duty_coach_open" || showCoach) && (topic !== "duty_referee_open" || me.referee) && (topic !== "duty_open" || me.helperTeams.length > 0),
  );
  const setChannel = (topic: DutyTopic, ch: { push: boolean; mail: boolean; sms: boolean }) =>
    void saving.run(api.put("/profile/duty-prefs", { channels: { [topic]: ch } }).then(() => mutate({ ...data, channels: { ...data.channels, [topic]: ch } })));
  return (
    <section class="stack-sm" aria-label={t`Helper plan`}>
      <div class="row-gap" style={{ justifyContent: "space-between" }}>
        <h2 class="section-title">
          <Trans>Helper plan</Trans>
        </h2>
        <SavedNote show={saving.saved} />
      </div>
      <div class="duty-channels" role="table" aria-label={t`Notifications in the helper plan`}>
        <div role="row" class="head">
          <span role="columnheader">
            <Trans>Notification</Trans>
          </span>
          <span role="columnheader">
            <Trans>Push</Trans>
          </span>
          <span role="columnheader">
            <Trans>Mail</Trans>
          </span>
          {data.smsAvailable ? (
            <span role="columnheader">
              <Trans>SMS</Trans>
            </span>
          ) : null}
        </div>
        {topics.map((topic) => {
          const label = labels[topic];
          return (
            <div role="row">
              <span role="cell">{label}</span>
              <span role="cell">
                <input
                  type="checkbox"
                  aria-label={t`${label} by push`}
                  checked={data.channels[topic].push}
                  disabled={saving.busy}
                  onChange={(e) => setChannel(topic, { ...data.channels[topic], push: (e.target as HTMLInputElement).checked })}
                />
              </span>
              <span role="cell">
                <input
                  type="checkbox"
                  aria-label={t`${label} by mail`}
                  checked={data.channels[topic].mail}
                  disabled={saving.busy}
                  onChange={(e) => setChannel(topic, { ...data.channels[topic], mail: (e.target as HTMLInputElement).checked })}
                />
              </span>
              {data.smsAvailable ? (
                <span role="cell">
                  <input
                    type="checkbox"
                    aria-label={t`${label} by SMS`}
                    checked={data.channels[topic].sms}
                    disabled={saving.busy}
                    onChange={(e) => setChannel(topic, { ...data.channels[topic], sms: (e.target as HTMLInputElement).checked })}
                  />
                </span>
              ) : null}
            </div>
          );
        })}
      </div>
      {!data.mailAddressVerified ? (
        <p class="small muted">
          <Trans>
            Mails go to the confirmed address you sign in with. You don't have one yet, add it under <a href="/profil/geraete">Profile → Sign-in</a>.
          </Trans>
        </p>
      ) : (
        <p class="small muted">
          <Trans>Mails go to the address you sign in with.</Trans>
        </p>
      )}
    </section>
  );
}

export interface Security {
  email: string | null;
  emailVerified: boolean;
  phone: string | null;
  phoneVerified: boolean;
  passkeys: { id: string; label: string | null; createdAt: string; lastUsedAt: string | null; synced: boolean }[];
  sessions: { id: string; deviceLabel: string; createdAt: string; expiresAt: string; current: boolean }[];
}

/** Address for signing in by e-mail code. Nobody but you sees it. */
export function EmailSection(props: { data: Security; reload: () => Promise<unknown>; title?: string; hint?: string; hideTitle?: boolean }) {
  const { data } = props;
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(data.email ?? "");
  const [pending, setPending] = useState<{ requestId: string; email: string } | null>(null);

  const save = async (email: string) => {
    const res = await api.put<{ verified: boolean; requestId?: string }>("/me/email", { email });
    await props.reload();
    if (res.requestId) setPending({ requestId: res.requestId, email });
    setEditing(false);
  };

  return (
    <section class="stack-sm" aria-label={t`E-mail for signing in`}>
      {props.hideTitle ? null : <h2 class="section-title">{props.title ?? <Trans>E-mail for signing in</Trans>}</h2>}
      {props.hint ? <p class="small muted">{props.hint}</p> : null}
      <div class="card card-pad stack-sm">
        {pending ? (
          <EmailCodeForm
            requestId={pending.requestId}
            email={pending.email}
            onDone={async () => {
              setPending(null);
              toast(t`E-mail address confirmed.`);
              await props.reload();
            }}
            onResend={() => save(pending.email)}
          />
        ) : editing ? (
          <>
            <TextField label={t`E-mail address`} type="email" value={value} onInput={setValue} autoComplete="email" inputMode="email" maxLength={254} />
            <div class="btn-row">
              <Button variant="primary" disabled={!isEmail(value)} onClick={() => save(value.trim().toLowerCase())}>
                <Trans>Send code</Trans>
              </Button>
              <Button variant="ghost" onClick={() => setEditing(false)}>
                <Trans>Cancel</Trans>
              </Button>
            </div>
          </>
        ) : (
          <>
            {data.email ? (
              <p>
                <strong>{data.email}</strong>
                <br />
                <span class="small muted">{data.emailVerified ? t`Confirmed. You can use it to sign in with a code.` : t`Not confirmed yet.`}</span>
              </p>
            ) : (
              <p class="muted">
                <Trans>No address on file yet. With a confirmed address you can get back into the app with a code if your passkey is missing.</Trans>
              </p>
            )}
            <div class="btn-row">
              <Button
                onClick={() => {
                  setValue(data.email ?? "");
                  setEditing(true);
                }}
              >
                {data.email ? t`Change` : t`Add address`}
              </Button>
              {data.email && !data.emailVerified ? (
                <Button onClick={() => save(data.email!)}>
                  <Trans>Send code</Trans>
                </Button>
              ) : null}
              {data.email && data.passkeys.length ? (
                <Button
                  variant="ghost"
                  onClick={async () => {
                    if (!(await confirmDialog({ title: t`Remove address?`, message: t`After that you can only sign in with your passkey.`, confirmLabel: t`Remove` }))) return;
                    await api.del("/me/email");
                    invalidate(REACH_PATH);
                    await props.reload();
                  }}
                >
                  <Trans>Remove</Trans>
                </Button>
              ) : null}
            </div>
          </>
        )}
        <p class="small muted">
          <Trans>For signing in and for reminders by e-mail. Neither coaches nor admins see the address.</Trans>
        </p>
      </div>
    </section>
  );
}

/** Mobile number for codes and reminders by SMS (SMS module). Nobody but you sees it. */
function PhoneSection(props: { data: Security; reload: () => Promise<unknown> }) {
  const { data } = props;
  const [value, setValue] = useState(data.phone ?? "");
  const [editing, setEditing] = useState(false);
  const [pending, setPending] = useState<{ requestId: string; phone: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const save = async (phone: string) => {
    setError(null);
    try {
      const res = await api.put<{ verified: boolean; requestId?: string }>("/me/phone", { phone });
      await props.reload();
      if (res.requestId) setPending({ requestId: res.requestId, phone });
      setEditing(false);
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <section class="stack-sm" aria-label={t`Mobile number`}>
      <h2 class="section-title">
        <Trans>Mobile number</Trans>
      </h2>
      <div class="card card-pad stack-sm">
        {pending ? (
          <EmailCodeForm
            channel="sms"
            requestId={pending.requestId}
            email={pending.phone}
            onDone={async () => {
              setPending(null);
              toast(t`Mobile number confirmed.`);
              await props.reload();
            }}
            onResend={() => save(pending.phone)}
          />
        ) : editing ? (
          <>
            <TextField label={t`Mobile number`} type="tel" value={value} onInput={setValue} autoComplete="tel" inputMode="text" maxLength={30} placeholder="+49 151 23456789" />
            {error ? <Notice kind="warn">{error}</Notice> : null}
            <div class="btn-row">
              <Button variant="primary" disabled={value.trim().length < 6} onClick={() => save(value.trim())}>
                <Trans>Send code</Trans>
              </Button>
              <Button variant="ghost" onClick={() => setEditing(false)}>
                <Trans>Cancel</Trans>
              </Button>
            </div>
          </>
        ) : (
          <>
            {data.phone ? (
              <p>
                <strong>{data.phone}</strong>
                <br />
                <span class="small muted">{data.phoneVerified ? t`Confirmed. You can sign in with a code by SMS.` : t`Not confirmed yet.`}</span>
              </p>
            ) : (
              <p class="muted">
                <Trans>Optional: with a confirmed mobile number you can sign in with a code by SMS and get helper plan reminders by SMS.</Trans>
              </p>
            )}
            <div class="btn-row">
              <Button
                onClick={() => {
                  setValue(data.phone ?? "");
                  setEditing(true);
                }}
              >
                {data.phone ? t`Change` : t`Add number`}
              </Button>
              {data.phone ? (
                <Button
                  variant="ghost"
                  onClick={async () => {
                    await api.del("/me/phone");
                    await props.reload();
                  }}
                >
                  <Trans>Remove</Trans>
                </Button>
              ) : null}
            </div>
          </>
        )}
        <p class="small muted">
          <Trans>Only for codes and reminders you choose. Neither coaches nor admins see the number.</Trans>
        </p>
      </div>
    </section>
  );
}

export function DevicesPage() {
  useDocumentTitle(t`Passkeys and devices`);
  const smsOn = useModule("sms");
  const { data, error, reload } = useQuery<Security>("/me/security");
  return (
    <main class="page">
      <TopBar title={t`Passkeys and devices`} kicker={t`Security`} back="/profil" />
      <div class="content">
        {error ? <ErrorBox error={error} onRetry={reload} /> : null}
        {!data ? <Spinner /> : null}
        {data ? (
          <>
            {!data.passkeys.length ? (
              <Notice icon="key">
                <Trans>
                  <strong>Set up a passkey.</strong> It is the safest way to sign in: Face ID, fingerprint or screen lock, without a password and without a code
                  by e-mail.
                </Trans>
              </Notice>
            ) : null}
            <EmailSection data={data} reload={reload} />
            {smsOn ? <PhoneSection data={data} reload={reload} /> : null}
            <section class="stack-sm" aria-label={t`Passkeys`}>
              <h2 class="section-title">
                <Trans>Passkeys</Trans>
              </h2>
              <ul class="list">
                {data.passkeys.map((p) => {
                  const created = stamp(p.createdAt);
                  const lastUsed = p.lastUsedAt ? stamp(p.lastUsedAt) : null;
                  return (
                  <li class="list-row">
                    <Icon name="key" size={22} />
                    <span class="main">
                      <span class="title">{p.label ?? t`Passkey`}</span>
                      <span class="sub">
                        <Trans>Since {created}</Trans>
                        {lastUsed ? ` · ${t`last used ${lastUsed}`}` : ""}
                        {p.synced ? ` · ${t`synced`}` : ""}
                      </span>
                    </span>
                    {data.passkeys.length > 1 || data.emailVerified ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={t`Remove passkey`}
                        onClick={async () => {
                          if (!(await confirmDialog({ title: t`Remove passkey?`, message: t`You will no longer be able to sign in with this passkey.`, confirmLabel: t`Remove`, danger: true }))) return;
                          await api.del(`/me/passkeys/${encodeURIComponent(p.id)}`);
                          await reload();
                        }}
                      >
                        <Icon name="trash" size={18} />
                      </Button>
                    ) : null}
                  </li>
                  );
                })}
              </ul>
              <Button
                icon="plus"
                onClick={async () => {
                  try {
                    await registerPasskey("/me/passkeys", {});
                    toast(t`Additional passkey set up.`);
                    await reload();
                  } catch (err) {
                    toast(errorMessage(err), "error");
                  }
                }}
              >
                {data.passkeys.length ? t`Add another passkey` : t`Set up passkey`}
              </Button>
              <p class="small muted">
                <Trans>Tip: a second passkey, e.g. on a tablet, helps if you lose your phone.</Trans>
              </p>
            </section>
            <section class="stack-sm" aria-label={t`Signed-in devices`}>
              <h2 class="section-title">
                <Trans>Signed in on</Trans>
              </h2>
              <ul class="list">
                {data.sessions.map((s) => {
                  const since = stamp(s.createdAt);
                  return (
                  <li class="list-row">
                    <Icon name="phone" size={22} />
                    <span class="main">
                      <span class="title">
                        {s.deviceLabel}{" "}
                        {s.current ? (
                          <span class="badge">
                            <Trans>This device</Trans>
                          </span>
                        ) : null}
                      </span>
                      <span class="sub">
                        <Trans>Signed in since {since}</Trans>
                      </span>
                    </span>
                    {!s.current ? (
                      <Button
                        size="sm"
                        onClick={async () => {
                          await api.del(`/me/sessions/${s.id}`);
                          toast(t`Device signed out.`);
                          await reload();
                          invalidate("/me/security");
                        }}
                      >
                        <Trans>Sign out</Trans>
                      </Button>
                    ) : null}
                  </li>
                  );
                })}
              </ul>
            </section>
          </>
        ) : null}
      </div>
    </main>
  );
}

/** Profile → My events in the calendar: the personal calendar feed and what goes into it. */
export function CalendarPage() {
  useDocumentTitle(t`Calendar`);
  return (
    <main class="page">
      <TopBar title={t`Calendar`} kicker={t`Profile`} back="/profil" />
      <div class="content">
        <MyCalendar />
      </div>
    </main>
  );
}
