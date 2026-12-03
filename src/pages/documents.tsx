// Profile → Club documents: files the club shares with every member (e.g. its code of conduct). The list is
// public/documentos/index.json next to the files ({ title, sub?, href }); without it the profile shows no entry.
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useEffect, useState } from "preact/hooks";
import { Icon } from "../icons";
import { Spinner, TopBar, useDocumentTitle } from "../ui";

export interface ClubDocument {
  title: string;
  sub?: string;
  href: string;
}

let loaded: Promise<ClubDocument[]> | null = null;

/** The club's documents; null while loading, [] when there are none. Loaded once per app start. */
export function useClubDocuments(): ClubDocument[] | null {
  const [docs, setDocs] = useState<ClubDocument[] | null>(null);
  useEffect(() => {
    loaded ??= fetch("/documentos/index.json")
      .then((r) => (r.ok ? (r.json() as Promise<ClubDocument[]>) : []))
      .catch(() => []);
    let alive = true;
    void loaded.then((d) => alive && setDocs(Array.isArray(d) ? d : []));
    return () => {
      alive = false;
    };
  }, []);
  return docs;
}

export function DocumentsPage() {
  useDocumentTitle(t`Club documents`);
  const docs = useClubDocuments();
  return (
    <main class="page">
      <TopBar title={t`Club documents`} kicker={t`Profile`} back="/profil" />
      <div class="content">
        {!docs ? <Spinner /> : null}
        {docs && !docs.length ? (
          <p class="muted">
            <Trans>The club has not shared any documents yet.</Trans>
          </p>
        ) : null}
        {docs?.length ? (
          <ul class="list">
            {docs.map((d) => (
              <li>
                {/* A new tab: the files are not pages of the app (public/sw.js leaves /documentos/ alone) */}
                <a class="list-row" href={d.href} target="_blank" rel="noopener">
                  <Icon name="download" size={22} />
                  <span class="main">
                    <span class="title">{d.title}</span>
                    {d.sub ? <span class="sub">{d.sub}</span> : null}
                  </span>
                  <Icon name="chevron" size={18} />
                </a>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </main>
  );
}
