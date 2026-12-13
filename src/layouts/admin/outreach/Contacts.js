import { useCallback, useEffect, useState } from "react";
import PropTypes from "prop-types";
import {
  Alert,
  Box,
  Button,
  Chip,
  Divider,
  Drawer,
  IconButton,
  LinearProgress,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
  useMediaQuery,
} from "@mui/material";
import Close from "@mui/icons-material/Close";
import {
  card,
  dateLabel,
  Field,
  groups,
  Hint,
  human,
  row,
  SourceLink,
  stages,
  useOutreach,
} from "./common";

const filters = {
  group: { "": "All groups", ...groups },
  verification: {
    "": "Any verification",
    verified: "Verified",
    unverified: "Unverified",
    bounced: "Bounced",
  },
  stage: { "": "All stages", 1: stages[0], 2: stages[1], 3: stages[2] },
  status: {
    "": "All statuses",
    eligible: "Eligible",
    held: "Held",
    paused: "Paused",
    suppressed: "Suppressed",
    complete: "Complete",
    sent_awaiting_reply: "Awaiting reply",
    reply_received_handoff: "Reply received",
    not_a_fit: "Not a fit",
  },
};
const initial = { q: "", group: "", verification: "", stage: "", status: "", due: "" };
const pageSize = 20;
const fullName = (c) => [c.firstName, c.lastName].filter(Boolean).join(" ") || "Unnamed contact";
const empty = "—";
const contactStatus = (c) => (c.suppressed ? "Suppressed" : c.paused ? "Paused" : human(c.status));

function ContactDetail({ contact, close, refresh }) {
  const { save, busy, notice } = useOutreach();
  const [basis, setBasis] = useState(contact.basis || "");
  const [evidence, setEvidence] = useState(contact.evidence || "");
  const [expiry, setExpiry] = useState(contact.expiresAt?.slice(0, 10) || "");
  const c = contact;
  async function update(operation) {
    if (
      operation === "suppress" &&
      !window.confirm(
        "Suppress " +
          (c.email || fullName(c)) +
          " across all outreach? Resume will not undo suppression."
      )
    )
      return;
    const details =
      operation === "basis"
        ? {
            basis,
            evidence,
            expiresAt: expiry ? new Date(expiry + "T00:00:00Z").toISOString() : null,
          }
        : {};
    const ok = await save("updateContact", { id: c.id, operation, ...details }, "Contact updated.");
    if (ok) {
      refresh();
      close();
    }
  }
  const hold = c.reason || c.hold;
  return (
    <Drawer
      anchor="right"
      open
      onClose={close}
      PaperProps={{
        role: "dialog",
        "aria-modal": "true",
        "aria-labelledby": "outreach-person",
        sx: { width: "min(100%, 480px)", p: 2.75, overflowWrap: "anywhere" },
      }}
    >
      <Box sx={{ ...row, justifyContent: "space-between" }}>
        <Typography component="h3" variant="h6" id="outreach-person">
          {fullName(c)}
        </Typography>
        <IconButton onClick={close} aria-label="Close contact">
          <Close />
        </IconButton>
      </Box>
      <Hint>{[c.title, c.company].filter(Boolean).join(" · ")}</Hint>
      <Hint>{c.email}</Hint>
      <Box sx={{ ...row, my: 1.5 }}>
        <Chip label={groups[c.group] || "No group"} />
        <Chip label={c.verification || "Unknown verification"} />
        <Chip label={contactStatus(c)} />
        {c.hubspotUrl && <SourceLink url={c.hubspotUrl}>Open in HubSpot</SourceLink>}
      </Box>
      {notice?.severity === "error" && <Alert severity="error">{notice.message}</Alert>}
      {hold && <Alert severity="warning">{human(hold)}</Alert>}
      <Box sx={{ ...row, my: 2 }}>
        <Button
          variant="outlined"
          disabled={busy || c.suppressed || c.optOut}
          onClick={() => update(c.paused ? "resume" : "pause")}
        >
          {c.paused ? "Resume" : "Pause"}
        </Button>
        <Button color="error" disabled={busy || c.suppressed} onClick={() => update("suppress")}>
          Suppress
        </Button>
      </Box>
      <Divider />
      <Typography component="h4" variant="subtitle1" mt={2}>
        Contact history
      </Typography>
      <Hint>
        SendCount {c.sendcount ?? empty} · Last send {dateLabel(c.lastAt)}
      </Hint>
      <Hint>
        Next action ·{" "}
        {c.nextAt
          ? (stages[c.stage - 1] || "Check eligibility") + " · " + dateLabel(c.nextAt)
          : "None scheduled"}
      </Hint>
      <Box my={1.5}>
        {c.timeline?.length ? (
          c.timeline.map((event, i) => (
            <Box key={i} sx={{ py: 0.75, pl: 1.5, borderLeft: "2px solid #c1d5e6" }}>
              <Typography variant="body2">{human(event.event)}</Typography>
              <Hint>{dateLabel(event.at)}</Hint>
            </Box>
          ))
        ) : (
          <Hint>No recorded sequence events.</Hint>
        )}
      </Box>
      <Box sx={{ ...card, my: 1 }}>
        <Typography component="h4" variant="subtitle2">
          Research evidence · {c.source || "Source unknown"}
        </Typography>
        <Hint>{c.research || "No source evidence recorded."}</Hint>
        {c.pitch && (
          <Box mt={1}>
            <Hint>Draft context only · {c.pitch}</Hint>
          </Box>
        )}
      </Box>
      <Typography variant="subtitle1" component="h4" my={1}>
        Basis for outreach
      </Typography>
      <Hint>
        A public address alone is insufficient. Record permission and its supporting evidence.
        Resuming cannot override suppression or missing history.
      </Hint>
      <Box sx={{ display: "grid", gap: 2.5, my: 2.5 }}>
        <Field
          label="Basis"
          value={basis}
          onChange={setBasis}
          options={{
            "": "Select basis",
            express: "Express consent",
            implied: "Implied consent",
            other: "Other permitted basis (if enabled)",
          }}
        />
        <Field label="Evidence" multiline minRows={3} value={evidence} onChange={setEvidence} />
        <Field
          label="Expires at start of date (UTC)"
          type="date"
          value={expiry}
          onChange={setExpiry}
          required={basis === "implied"}
        />
        <Button
          variant="contained"
          disabled={busy || !basis || !evidence.trim() || (!expiry && basis === "implied")}
          onClick={() => update("basis")}
        >
          Save basis
        </Button>
      </Box>
    </Drawer>
  );
}
ContactDetail.propTypes = {
  contact: PropTypes.object.isRequired,
  close: PropTypes.func.isRequired,
  refresh: PropTypes.func.isRequired,
};

export default function Contacts({ active }) {
  const { request, data, save, busy } = useOutreach();
  const compact = useMediaQuery("(max-width: 1024px)");
  const [query, setQuery] = useState(initial);
  const [page, setPage] = useState(0);
  const [results, setResults] = useState(null);
  const [selected, setSelected] = useState();
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision((n) => n + 1), []);
  useEffect(() => {
    if (!active) return;
    let ignore = false;
    setLoading(true);
    const timer = setTimeout(async () => {
      const response = await request("contacts", {
        ...query,
        page,
        pageSize,
        stage: query.stage ? Number(query.stage) : "",
      });
      if (!ignore) {
        setResults(response);
        setLoading(false);
      }
    }, 250);
    return () => {
      ignore = true;
      clearTimeout(timer);
    };
  }, [active, request, query, page, revision, data.health?.syncedAt]);
  const filter = (key, value) => {
    setPage(0);
    setQuery((previous) => ({ ...previous, [key]: value }));
  };
  const sync = async () => {
    if (await save("sync", {}, "HubSpot sync requested. Check the last sync time for completion."))
      refresh();
  };
  const open = async (id) => setSelected(await request("contact", { id }));
  return (
    <>
      <Box sx={{ ...row, mb: 2.5, justifyContent: "space-between" }}>
        <Box>
          <Typography component="h3" variant="subtitle1">
            HubSpot contacts
          </Typography>
          <Hint>
            Last sync · {dateLabel(data.health?.syncedAt)} ·{" "}
            {data.health?.hubspot || "Check HubSpot connection"}
          </Hint>
        </Box>
        <Box sx={row}>
          <Button disabled={busy} onClick={sync} variant="outlined">
            Sync HubSpot
          </Button>
          <Button
            onClick={() => {
              setPage(0);
              setQuery(initial);
            }}
          >
            Clear filters
          </Button>
        </Box>
      </Box>
      <Box
        sx={{
          display: "grid",
          gridTemplateColumns: {
            xs: "1fr",
            sm: "repeat(2,minmax(0,1fr))",
            md: "repeat(3,minmax(0,1fr))",
            xl: "1.4fr 1fr 1fr 1fr 1fr 1fr",
          },
          gap: 2,
        }}
      >
        <Field
          label="Search contacts"
          type="search"
          value={query.q}
          onChange={(v) => filter("q", v)}
          placeholder="Name, email or company"
        />
        {Object.entries(filters).map(([field, options]) => (
          <Field
            key={field}
            label={field[0].toUpperCase() + field.slice(1)}
            value={query[field]}
            onChange={(v) => filter(field, v)}
            options={options}
          />
        ))}
        <Field label="Due by" type="date" value={query.due} onChange={(v) => filter("due", v)} />
      </Box>
      <Box mt={2}>
        {loading && <LinearProgress aria-label="Finding contacts" />}
        {compact &&
          results?.rows.map((c) => (
            <Box key={c.id} component="article" sx={{ ...card, mb: 1.5 }}>
              <Box sx={{ ...row, justifyContent: "space-between" }}>
                <Button
                  onClick={() => open(c.id)}
                  sx={{ p: 0, textAlign: "left", color: "#106483" }}
                >
                  {fullName(c)}
                </Button>
                <Chip label={groups[c.group] || "Unassigned"} />
              </Box>
              <Hint>{[c.title, c.company].filter(Boolean).join(" · ")}</Hint>
              <Hint>
                {c.email || empty} · {c.verification || "Unknown verification"}
              </Hint>
              <Box sx={{ my: 1.25, p: 1, borderRadius: 1, bgcolor: "background.default" }}>
                <Typography variant="subtitle2">Next action · {contactStatus(c)}</Typography>
                <Hint>
                  {c.nextAt
                    ? stages[c.stage - 1] + " · " + dateLabel(c.nextAt)
                    : human(c.reason || c.hold || "No action scheduled")}
                </Hint>
              </Box>
              <Hint>
                SendCount {c.sendcount ?? empty} · Last send {dateLabel(c.lastAt)}
              </Hint>
              {c.hubspotUrl && <SourceLink url={c.hubspotUrl}>Open in HubSpot</SourceLink>}
            </Box>
          ))}
        {!compact && !!results?.rows.length && (
          <TableContainer sx={{ border: 1, borderColor: "divider", borderRadius: 1 }} tabIndex={0}>
            <Table aria-label="HubSpot contacts" sx={{ minWidth: 890 }}>
              <TableHead>
                <TableRow>
                  {[
                    "Contact",
                    "Role and company",
                    "Group",
                    "SendCount",
                    "Last send",
                    "Next action",
                    "HubSpot",
                  ].map((title) => (
                    <TableCell key={title}>{title}</TableCell>
                  ))}
                </TableRow>
              </TableHead>
              <TableBody>
                {results.rows.map((c) => (
                  <TableRow key={c.id} hover>
                    <TableCell>
                      <Button
                        sx={{ p: 0, minHeight: 24, textAlign: "left", color: "#106483" }}
                        onClick={() => open(c.id)}
                      >
                        {fullName(c)}
                      </Button>
                      <Hint>{c.email || empty}</Hint>
                    </TableCell>
                    <TableCell>
                      {c.title || empty}
                      <Hint>{c.company}</Hint>
                    </TableCell>
                    <TableCell>
                      {groups[c.group] || "Unassigned"}
                      <Hint>{c.verification}</Hint>
                    </TableCell>
                    <TableCell>{c.sendcount ?? empty}</TableCell>
                    <TableCell>{dateLabel(c.lastAt)}</TableCell>
                    <TableCell>
                      {contactStatus(c)}
                      <Hint>
                        {c.nextAt
                          ? stages[c.stage - 1] + " · " + dateLabel(c.nextAt)
                          : human(c.reason || c.hold)}
                      </Hint>
                    </TableCell>
                    <TableCell>
                      {c.hubspotUrl ? <SourceLink url={c.hubspotUrl}>Open</SourceLink> : empty}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
        {!loading && !results?.rows.length && (
          <Box sx={card}>
            <Hint>
              {results
                ? "No matching contacts. Clear filters or sync with HubSpot."
                : "Could not load contacts. Check integration health and retry."}
            </Hint>
          </Box>
        )}
        {results && (
          <Box sx={{ ...row, mt: 1.25, justifyContent: "flex-end" }}>
            <Hint>
              {results.total} {results.total === 1 ? "match" : "matches"} · Page {page + 1} of{" "}
              {Math.max(1, Math.ceil(results.total / pageSize))}
            </Hint>
            <Button disabled={loading || !page} onClick={() => setPage(page - 1)}>
              Previous
            </Button>
            <Button
              disabled={loading || (page + 1) * pageSize >= results.total}
              onClick={() => setPage(page + 1)}
            >
              Next
            </Button>
          </Box>
        )}
      </Box>
      {selected && (
        <ContactDetail contact={selected} close={() => setSelected(null)} refresh={refresh} />
      )}
    </>
  );
}
Contacts.propTypes = { active: PropTypes.bool.isRequired };
