import { Fragment, useEffect, useRef, useState } from "react";
import PropTypes from "prop-types";
import { Alert, Button, Box, Chip, Divider, Typography } from "@mui/material";
import AutoAwesomeOutlined from "@mui/icons-material/AutoAwesomeOutlined";
import SequenceLaunch from "./SequenceLaunch";
import { card, Field, grid, groups, Hint, row, stages, useOutreach } from "./common";

function Preview({ text, group }) {
  const { request, data } = useOutreach();
  const [name, setName] = useState("Alex");
  const [mode, setMode] = useState("sample");
  const [q, setQ] = useState("");
  const [contacts, setContacts] = useState([]);
  const [searched, setSearched] = useState(false);
  const [contactId, setId] = useState("");
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    setResult(null);
  }, [text, mode, contactId, name, data]);
  async function search() {
    setLoading(true);
    const response = await request("contacts", { group, q, page: 0, pageSize: 20 });
    setContacts(response?.rows || []);
    setSearched(true);
    setLoading(false);
  }
  async function preview() {
    setLoading(true);
    const message = await request("preview", {
      subject: text.subject,
      body: text.body,
      ...(mode === "sample" ? { name } : { contactId }),
    });
    setResult(message);
    setLoading(false);
  }
  return (
    <Box sx={{ ...card, bgcolor: "background.default" }}>
      <Typography variant="subtitle1" component="h4" mb={1.5}>
        Preview
      </Typography>
      <Box sx={grid()}>
        <Field
          label="Preview with"
          value={mode}
          options={{ sample: "Sample name", real: "HubSpot contact" }}
          onChange={setMode}
        />
        {mode === "sample" ? (
          <Field label="First name" value={name} onChange={setName} placeholder={data.fallback} />
        ) : (
          <Field
            label="Search this group"
            type="search"
            value={q}
            onChange={(v) => {
              setQ(v);
              setId("");
              setContacts([]);
              setSearched(false);
            }}
          />
        )}
      </Box>
      {mode === "real" && (
        <Box mt={1}>
          <Button onClick={search} disabled={loading}>
            Find contacts
          </Button>
          {!!contacts.length ? (
            <Field
              label="Contact"
              sx={{ mt: 1 }}
              value={contactId}
              onChange={setId}
              options={{
                "": "Select contact",
                ...Object.fromEntries(
                  contacts.map((c) => [
                    c.id,
                    [c.firstName, c.lastName, c.email].filter(Boolean).join(" "),
                  ])
                ),
              }}
            />
          ) : (
            searched && <Hint>No matching contacts. Check the group or sync HubSpot.</Hint>
          )}
        </Box>
      )}
      <Button
        variant="outlined"
        sx={{ my: 1.5 }}
        disabled={loading || !text.body || !text.subject || (mode === "real" && !contactId)}
        onClick={preview}
      >
        Preview email
      </Button>
      <Divider />
      <Box py={2} sx={{ whiteSpace: "pre-line" }}>
        <Hint>From · {result?.sender || data.sender || "Sender unconfigured"}</Hint>
        {result ? (
          <>
            <Typography component="h5" variant="subtitle1" my={1.5}>
              {result.subject}
            </Typography>
            <Typography component="div" variant="body2" sx={{ whiteSpace: "pre-wrap" }}>
              {result.body}
            </Typography>
          </>
        ) : (
          <>
            <Typography variant="body2" my={2}>
              Preview the greeting and footer here before publishing. No email will be sent.
            </Typography>
            <Hint>
              {data.footer || "Configure sender details and an opt-out footer before activation."}
            </Hint>
          </>
        )}
      </Box>
    </Box>
  );
}
Preview.propTypes = { text: PropTypes.object.isRequired, group: PropTypes.string.isRequired };

const emptyMessage = { subject: "", body: "" };
const messages = (record) => record?.draft || record?.published || emptyMessage;

export default function Templates() {
  const { data, save, changeTab, request, busy } = useOutreach();
  const [group, setGroup] = useState("talks");
  const [stage, setStage] = useState(1);
  const [edits, setEdits] = useState({});
  const [instructions, setInstructions] = useState("");
  const [suggestion, setSuggestion] = useState(null);
  const [drafting, setDrafting] = useState(false);
  const subject = useRef();
  const body = useRef();
  const sequence = data.templates[group] || [];
  const record = sequence[stage - 1];
  const settings = data.schedules[group];
  const key = group + stage;
  const text = edits[key] || messages(record);
  const earlierMissing = stages.slice(0, stage - 1).some((_, index) => !sequence[index]?.published);
  const tokenError = /[{}]/.test((text.subject + " " + text.body).replaceAll("{name}", ""));
  const validFields = !tokenError && !/[\r\n]/.test(text.subject);
  const allowed = text.subject.trim() && text.body.trim() && validFields;
  const disabledAI = data.paused || !data.paid || !!data.aiReason || busy || drafting;
  const stale = edits[key] && edits[key].baseVersion !== record?.version;
  const discard = () => setEdits((old) => ({ ...old, [key]: undefined }));
  const edit = (patch) =>
    setEdits((old) => ({
      ...old,
      [key]: { ...text, ...patch, baseVersion: old[key]?.baseVersion ?? record?.version },
    }));
  const insert = (field, ref) => {
    const { selectionStart, selectionEnd } = ref.current;
    edit({
      [field]: text[field].slice(0, selectionStart) + "{name}" + text[field].slice(selectionEnd),
    });
    requestAnimationFrame(() => {
      ref.current?.focus();
      ref.current?.setSelectionRange(selectionStart + 6, selectionStart + 6);
    });
  };
  const saveTemplate = async (operation) => {
    if (
      operation === "delete" &&
      !window.confirm(
        "Delete the draft and published version of " +
          stages[stage - 1] +
          " for " +
          groups[group] +
          "? Send history stays intact. Removing a published version pauses sending."
      )
    )
      return;
    if (
      operation === "publish" &&
      !window.confirm(
        "Publish " +
          stages[stage - 1] +
          " for " +
          groups[group] +
          "? Pending emails will use this version."
      )
    )
      return;
    if (
      await save(
        "template",
        {
          operation,
          group,
          stage,
          subject: text.subject,
          body: text.body,
          version: record?.version || 0,
        },
        {
          publish: "Published for future sends.",
          draft: "Draft saved. Published messages are unchanged.",
          delete: "Template removed.",
        }[operation]
      )
    ) {
      discard();
      setSuggestion(null);
    }
  };
  async function draft(improve) {
    setDrafting(true);
    const response = await request("draft", {
      group,
      stage,
      improve,
      instructions,
      subject: text.subject,
      body: text.body,
    });
    setSuggestion(response);
    setDrafting(false);
  }
  const endAt = async (value) => {
    if (
      !window.confirm(
        "Set the last stage for " +
          groups[group] +
          " to " +
          stages[Number(value) - 1] +
          "? Current send history is preserved."
      )
    )
      return;
    await save(
      "schedule",
      { group, schedule: { ...settings, stages: Number(value) } },
      "Sequence length saved."
    );
  };
  function selectStage(next) {
    setStage(next);
    setSuggestion(null);
    setInstructions("");
  }
  return (
    <>
      <Box sx={{ ...row, justifyContent: "space-between", rowGap: 2 }}>
        <Field
          label="Outreach Group"
          options={groups}
          sx={{ maxWidth: 260 }}
          value={group}
          disabled={drafting || busy}
          onChange={(next) => {
            setGroup(next);
            selectStage(1);
          }}
        />
        <Field
          label="End sequence after"
          value={settings.stages}
          options={{ 1: stages[0], 2: stages[1], 3: stages[2] }}
          sx={{ maxWidth: 260 }}
          disabled={busy || drafting}
          onChange={endAt}
        />
      </Box>
      <SequenceLaunch
        key={group}
        group={group}
        editing={drafting || stages.some((_, i) => i < settings.stages && !!edits[group + (i + 1)])}
      />
      {group === "out_of_scope" && (
        <Alert severity="info" sx={{ mt: 2 }}>
          Template library only. This group is excluded from research and delivery.
        </Alert>
      )}
      <Box
        aria-label="Email sequence"
        sx={{ ...row, my: 2.5, flexDirection: { xs: "column", md: "row" }, gap: 1.25 }}
      >
        {stages.map((title, i) => (
          <Fragment key={title}>
            {i > 0 && (
              <Box sx={{ textAlign: "center" }}>
                {group !== "out_of_scope" ? (
                  <Button
                    sx={{ fontSize: 12, color: "text.secondary" }}
                    onClick={() => changeTab(1, group + "-wait" + i)}
                    aria-label={"Edit wait before " + title}
                  >
                    Wait {settings["wait" + i]} {settings["wait" + i] === 1 ? "day" : "days"} ↗
                  </Button>
                ) : (
                  <Hint>Inactive</Hint>
                )}
              </Box>
            )}
            <Button
              disabled={drafting || busy}
              aria-pressed={stage === i + 1}
              onClick={() => selectStage(i + 1)}
              variant={stage === i + 1 ? "contained" : "outlined"}
              sx={{
                flex: { xs: "auto", md: 1 },
                width: { xs: "100%", md: "auto" },
                gap: 1,
                justifyContent: "start",
                py: 1.25,
                px: 1.75,
                textAlign: "left",
              }}
            >
              <Box
                component="span"
                sx={{
                  fontWeight: 600,
                  borderRadius: 4,
                  px: 1,
                  py: 0.35,
                  bgcolor: stage === i + 1 ? "#ffffff22" : "#e8eff6",
                }}
              >
                {i + 1}
              </Box>
              <Box component="span">
                {title}
                <Typography variant="caption" component="span" display="block">
                  {i >= settings.stages
                    ? "Outside sequence"
                    : sequence[i]?.published
                    ? "Published v" + (sequence[i].published.version ?? sequence[i].version)
                    : sequence[i]?.draft
                    ? "Draft"
                    : "Empty"}
                  {edits[group + (i + 1)]
                    ? " · Edited"
                    : sequence[i]?.published && sequence[i]?.draft
                    ? " · Draft saved"
                    : ""}
                </Typography>
              </Box>
            </Button>
          </Fragment>
        ))}
      </Box>
      <Box
        sx={{
          display: "grid",
          gap: 2.5,
          gridTemplateColumns: { xs: "1fr", md: "minmax(0,1.12fr) minmax(0,1fr)" },
          alignItems: "start",
        }}
      >
        <Box sx={{ minWidth: 0 }}>
          <Box sx={row}>
            <Typography variant="subtitle1" component="h3">
              {stages[stage - 1]}
            </Typography>
            <Chip
              label={
                edits[key]
                  ? "Unsaved changes"
                  : record?.draft
                  ? "Draft"
                  : record?.published
                  ? "Published"
                  : "New"
              }
            />
          </Box>
          <Hint>
            Use {"{name}"} for the first name. Missing names use “{data.fallback}”. Change this
            fallback in Scheduling.
          </Hint>
          {earlierMissing && (
            <Alert severity="info" sx={{ mt: 1 }}>
              Publish the earlier stages before publishing this one.
            </Alert>
          )}
          {["subject", "body"].map((field) => {
            const ref = field === "subject" ? subject : body;
            return (
              <Box key={field} mt={2.5}>
                <Field
                  label={field === "subject" ? "Subject" : "Body"}
                  inputRef={ref}
                  value={text[field]}
                  disabled={busy || drafting}
                  onChange={(v) => edit({ [field]: v })}
                  multiline={field === "body"}
                  minRows={field === "body" ? 7 : undefined}
                />
                <Button
                  sx={{ fontSize: 12 }}
                  onClick={() => insert(field, ref)}
                  disabled={busy || drafting}
                  aria-label={"Insert {name} in " + field}
                >
                  + Insert {"{name}"}
                </Button>
              </Box>
            );
          })}
          {stale && (
            <Alert severity="warning">
              A newer version is available. Copy your edits before discarding to see it.
            </Alert>
          )}
          {tokenError && (
            <Alert severity="warning">Only {"{name}"} is supported. Remove other braces.</Alert>
          )}
          <Box sx={row}>
            <Button
              variant="outlined"
              disabled={
                busy ||
                drafting ||
                !validFields ||
                stale ||
                !(text.subject.trim() || text.body.trim())
              }
              onClick={() => saveTemplate("draft")}
            >
              Save draft
            </Button>
            <Button
              variant="contained"
              disabled={busy || drafting || !allowed || earlierMissing || stale}
              onClick={() => saveTemplate("publish")}
            >
              Publish
            </Button>
            <Button
              color="error"
              disabled={busy || drafting || stale || (!record?.draft && !record?.published)}
              onClick={() => saveTemplate("delete")}
            >
              Delete
            </Button>
            {edits[key] && (
              <Button disabled={busy || drafting} onClick={discard}>
                Discard edits
              </Button>
            )}
          </Box>
        </Box>
        <Box sx={{ minWidth: 0 }}>
          <Preview key={key} text={text} group={group} />
          <Box sx={{ ...card, mt: 2 }}>
            <Box sx={row}>
              <AutoAwesomeOutlined fontSize="small" color="secondary" />
              <Typography component="h4" variant="subtitle1">
                Writing assistance
              </Typography>
            </Box>
            <Hint>
              {data.aiReason ||
                (data.paused && "Release Pause all to use AI drafting.") ||
                (!data.paid
                  ? "Paid drafting is disabled."
                  : "Review suggestions before saving. Each request uses the shared AI budget.")}
            </Hint>
            <Field
              sx={{ mt: 2.5 }}
              label="Optional instructions"
              value={instructions}
              onChange={setInstructions}
              multiline
              minRows={2}
            />
            <Box sx={{ ...row, mt: 1 }}>
              <Button variant="outlined" onClick={() => draft(false)} disabled={disabledAI}>
                Draft with AI
              </Button>
              <Button onClick={() => draft(true)} disabled={disabledAI || !allowed}>
                Improve draft
              </Button>
            </Box>
            {drafting && <Hint>Preparing suggestion…</Hint>}
            {suggestion && (
              <Box mt={2}>
                <Typography variant="subtitle2">
                  Suggested subject · {suggestion.subject}
                </Typography>
                <Typography sx={{ whiteSpace: "pre-wrap", my: 1.5 }} variant="body2">
                  {suggestion.body}
                </Typography>
                <Box sx={row}>
                  <Button
                    variant="outlined"
                    onClick={() => {
                      edit(suggestion);
                      setSuggestion(null);
                    }}
                  >
                    Accept into editor
                  </Button>
                  <Button onClick={() => setSuggestion(null)}>Discard</Button>
                </Box>
              </Box>
            )}
          </Box>
        </Box>
      </Box>
    </>
  );
}
