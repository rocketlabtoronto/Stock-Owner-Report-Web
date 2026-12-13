import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import adminService from "services/adminService";
import OutreachPanel from "./index";
import { activeGroups, groups } from "./common";

jest.mock("services/adminService", () => ({ __esModule: true, default: { outreach: jest.fn() } }));

const mockContact = {
  id: "5",
  firstName: "Sam",
  lastName: "Lee",
  company: "Sample club",
  title: "Programming chair",
  email: "sam@example.test",
  group: "talks",
  sendcount: 0,
  verification: "verified",
  status: "held",
  timeline: [],
  reason: "Basis required",
  hubspotUrl: "https://example.test/demo",
};
function mockDashboard() {
  const settings = {
    enabled: false,
    hours: 24,
    timezone: "America/Toronto",
    time: "10:00",
    wait1: 5,
    wait2: 7,
    limit: 12,
    stages: 3,
  };
  const agent = {
    enabled: false,
    geography: "Canada",
    roles: "Program chair",
    exclusions: "",
    sources: "Event pages",
    method: "hosted",
    timezone: "America/Toronto",
    start: "09:00",
    end: "17:00",
    frequency: "daily",
    times: "10:00,14:00",
    intervalMinutes: 60,
    maxMinutes: 10,
    maxCandidates: 5,
    days: 3,
    target: 0,
    maxSearches: 2,
    maxTokens: 300000,
    maxUsd: 0,
    running: false,
  };
  const forecasts = {
    runs: ["2026-12-14T15:00:00Z", "2026-12-15T15:00:00Z", "2026-12-16T15:00:00Z"],
    introductions: 0,
    followups: 0,
  };
  return {
    environment: "Local demo",
    paused: false,
    live: false,
    writes: false,
    paid: false,
    dailyCap: 17,
    fallback: "there",
    health: { hubspot: "Synced", outlook: "Disabled", ai: "No budget" },
    sender: "SOR <host@example.test>",
    footer: "Example address",
    agents: Object.fromEntries(activeGroups.map((g) => [g, { ...agent }])),
    schedules: Object.fromEntries(
      Object.keys(groups).map((g, i) => [
        g,
        { ...settings, time: ["10:00", "10:30", "11:00", "11:30"][i], limit: [12, 2, 3, 0][i] },
      ])
    ),
    forecasts: Object.fromEntries(activeGroups.map((g) => [g, forecasts])),
    templates: Object.fromEntries(
      Object.keys(groups).map((g) => [
        g,
        [
          {
            version: 1,
            draft: {
              subject: "Hello {name}",
              body: "Would you be open to a conversation about a workshop?",
            },
          },
          { version: 0 },
          { version: 0 },
        ],
      ])
    ),
    aiReason: "No budget",
    budget: { daily: 0, monthly: 0, searches: 0, tokens: 0, candidates: 0, minutes: 0 },
    runner: { status: "Offline" },
    candidates: [],
  };
}
const byButton = (name) => screen.getByRole("button", { name });
const tab = (name) => fireEvent.click(screen.getByRole("tab", { name }));
async function open(dashboard = mockDashboard()) {
  adminService.outreach.mockImplementation(async (token, action, input) => {
    switch (action) {
      case "dashboard":
        return dashboard;
      case "preview":
        return {
          sender: dashboard.sender,
          subject: "Hello " + input.name,
          body: "Unsubscribe from all SOR outreach",
        };
      case "previewRun":
        return {
          ...dashboard.forecasts.talks,
          recipients: [
            { id: "demo", name: "Sample recipient", stage: 1, reason: "Introduction limit" },
          ],
        };
      case "contacts":
        return { total: 1, rows: [mockContact] };
      case "contact":
        return mockContact;
      case "draft":
        return { subject: "AI suggestion", body: "Revised text" };
      default:
        return { ok: true };
    }
  });
  render(<OutreachPanel token="session" onExpired={jest.fn()} />);
  expect(adminService.outreach).not.toHaveBeenCalled();
  fireEvent.click(byButton("Open outreach"));
  await screen.findByText("Local demo");
}
beforeEach(() => jest.resetAllMocks());

test("dry run separates local research from missing hosted keys and email delivery", async () => {
  const aiReason = "Missing OUTREACH_OPENAI_KEY";
  await open({
    ...mockDashboard(),
    paid: true,
    aiReason,
    runner: { status: "Online" },
    health: {
      hubspot: "Missing OUTREACH_HUBSPOT_TOKEN",
      outlook: "Sending off · host@example.test",
      ai: aiReason,
    },
  });
  const health = screen.getByRole("group", { name: "Integration status" }).textContent;
  expect(health).toContain("HubSpot · Missing OUTREACH_HUBSPOT_TOKEN");
  expect(health).toContain("Outlook · Sending off · host@example.test");
  expect(health).toContain("Local Codex research · Online");
  expect(health).toContain("Hosted AI drafting · Missing OUTREACH_OPENAI_KEY");
  expect(screen.getByText(/Dry run prevents Outlook from sending email/)).toBeTruthy();
  expect(screen.queryByText(/Paid API calls are enabled/)).toBeNull();
  fireEvent.click(screen.getByText("How to connect HubSpot and hosted AI"));
  expect(screen.getByText("crm.schemas.contacts.read")).toBeTruthy();
  expect(screen.getByRole("link", { name: /Supabase Edge Function Secrets/ }).href).toMatch(
    /^https:\/\/supabase.com\/dashboard/
  );
  expect(screen.getByRole("link", { name: /OpenAI project key/ }).href).toBe(
    "https://platform.openai.com/api-keys"
  );
  expect(byButton("Draft with AI").disabled).toBe(true);
});

test("an offline research runner does not disable configured hosted drafting", async () => {
  await open({
    ...mockDashboard(),
    live: true,
    paid: true,
    aiReason: "",
    health: { hubspot: "Synced", outlook: "Mailbox checked", ai: "Configured" },
  });
  const health = screen.getByRole("group", { name: "Integration status" }).textContent;
  expect(health).toContain("Local Codex research · Offline");
  expect(health).toContain("Hosted AI drafting · Configured");
  expect(screen.queryByText(/Dry run prevents Outlook/)).toBeNull();
  expect(byButton("Draft with AI").disabled).toBe(false);
});

test("opens four tabs, previews, blocks unknown tokens and disallows sequence gaps", async () => {
  await open();
  expect(screen.getAllByRole("tab").map((e) => e.textContent)).toEqual([
    "Email Templates",
    "Scheduling",
    "Contacts",
    "Exploration",
  ]);
  expect(byButton("Draft with AI").disabled).toBe(true);
  fireEvent.click(byButton("Preview email"));
  await screen.findByText("Hello Alex");
  fireEvent.change(screen.getByLabelText("Subject"), { target: { value: "Hi {company}" } });
  expect(byButton("Publish").disabled).toBe(true);
  fireEvent.change(screen.getByLabelText("Subject"), { target: { value: "New subject" } });
  fireEvent.click(byButton("Save draft"));
  await waitFor(() =>
    expect(adminService.outreach).toHaveBeenCalledWith(
      "session",
      "template",
      expect.objectContaining({
        group: "talks",
        operation: "draft",
        version: 1,
        subject: "New subject",
        stage: 1,
      })
    )
  );
  await screen.findByText(/Draft saved. Published/);
  fireEvent.click(screen.getByRole("button", { name: /1st Follow-up/, pressed: false }));
  fireEvent.change(screen.getByLabelText("Subject"), { target: { value: "After the workshop" } });
  fireEvent.change(screen.getByLabelText("Body"), { target: { value: "May I follow up?" } });
  expect(byButton("Publish").disabled).toBe(true);
});
test("an AI suggestion only changes the editor after acceptance", async () => {
  await open({ ...mockDashboard(), paid: true, aiReason: "" });
  fireEvent.click(byButton("Improve draft"));
  await screen.findByText(/Suggested subject/);
  expect(screen.getByLabelText("Subject").value).toBe("Hello {name}");
  fireEvent.click(byButton("Accept into editor"));
  expect(screen.getByLabelText("Subject").value).toBe("AI suggestion");
  expect(adminService.outreach.mock.calls.map((c) => c[1])).toEqual(["dashboard", "draft"]);
});
test("wait link focuses its correct control and requires a preview before changing the schedule", async () => {
  await open();
  fireEvent.click(byButton("Edit wait before 1st Follow-up"));
  const [input] = screen.getAllByLabelText("1st wait (d)");
  const focus = jest.spyOn(input, "focus");
  await waitFor(() => expect(focus).toHaveBeenCalled());
  focus.mockRestore();
  fireEvent.change(input, { target: { value: "8" } });
  expect(byButton("Save Talks").disabled).toBe(true);
  fireEvent.click(screen.getAllByRole("button", { name: "Preview next run" })[0]);
  await screen.findByText("Introduction limit");
  expect(byButton("Save Talks").disabled).toBe(false);
  expect(adminService.outreach).toHaveBeenCalledWith(
    "session",
    "previewRun",
    expect.objectContaining({
      group: "talks",
      schedule: expect.objectContaining({ wait1: 8 }),
      dailyCap: 17,
    })
  );
});
test("contact drawer requires evidence and an expiry for an implied basis", async () => {
  await open();
  tab("Contacts");
  fireEvent.click(await screen.findByText("Sam Lee"));
  const drawer = within(await screen.findByRole("dialog"));
  fireEvent.change(drawer.getByLabelText("Basis"), { target: { value: "implied" } });
  fireEvent.change(drawer.getByLabelText("Evidence"), { target: { value: "Documented example" } });
  expect(drawer.getByRole("button", { name: "Save basis" }).disabled).toBe(true);
  fireEvent.change(drawer.getByLabelText(/Expires at start/), { target: { value: "2030-01-09" } });
  fireEvent.click(drawer.getByRole("button", { name: "Save basis" }));
  await waitFor(() =>
    expect(adminService.outreach).toHaveBeenCalledWith(
      "session",
      "updateContact",
      expect.objectContaining({
        operation: "basis",
        basis: "implied",
        id: "5",
        expiresAt: "2030-01-09T00:00:00.000Z",
      })
    )
  );
});
test("shows local runner status and continuous target without starting research", async () => {
  await open();
  tab("Exploration");
  expect(screen.getByText(/Local runner/).textContent).toContain("Offline");
  fireEvent.click(screen.getAllByRole("button", { name: "Settings" })[0]);
  fireEvent.change(screen.getByLabelText("Frequency"), { target: { value: "continuous" } });
  await screen.findByText(/Target 36 contacts/);
  expect(adminService.outreach).toHaveBeenCalledTimes(1);
});
test("expired outreach authorization returns control to the administrator login", async () => {
  adminService.outreach.mockRejectedValueOnce({ status: 401, message: "Expired session" });
  const expired = jest.fn();
  render(<OutreachPanel token="old" onExpired={expired} />);
  fireEvent.click(byButton("Open outreach"));
  await waitFor(() => expect(expired).toHaveBeenCalledWith("Expired session"));
});

test("the launch checklist explains why the schedule is off", async () => {
  await open({
    ...mockDashboard(),
    launch: {
      talks: {
        expected: 0,
        total: 29,
        verified: 2,
        first: 0,
        documented: 0,
        blockers: ["Connect Outlook first."],
      },
    },
  });
  expect(screen.getByLabelText("Talks sending schedule").disabled).toBe(true);
  fireEvent.click(screen.getByText(/Before sending/));
  expect(screen.getByText("Connect Outlook first.")).toBeTruthy();
  expect(screen.getByText(/0 with a recorded send count/)).toBeTruthy();
});

test("the group switch requires saved edits and explicit approval of a recurring schedule", async () => {
  const d = mockDashboard();
  d.live = true;
  d.schedules.talks.stages = 1;
  d.launch = {
    talks: {
      expected: 1,
      total: 1,
      verified: 1,
      first: 1,
      documented: 1,
      blockers: [],
      review: "saved",
      next: d.forecasts.talks.runs[0],
    },
  };
  await open(d);
  const toggle = screen.getByLabelText("Talks sending schedule");
  fireEvent.change(screen.getByLabelText("Subject"), { target: { value: "unsaved" } });
  expect(toggle.disabled).toBe(true);
  fireEvent.click(byButton("Discard edits"));
  fireEvent.click(toggle);
  expect(screen.getByRole("dialog").textContent).toContain("Hello {name}");
  fireEvent.click(byButton("Cancel"));
  expect(adminService.outreach).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  fireEvent.click(toggle);
  fireEvent.click(byButton("Approve and schedule"));
  await waitFor(() =>
    expect(adminService.outreach).toHaveBeenCalledWith("session", "launch", {
      group: "talks",
      approve: true,
      review: "saved",
    })
  );
});
