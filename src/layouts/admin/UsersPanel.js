import { useCallback, useEffect, useRef, useState } from "react";
import PropTypes from "prop-types";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import Container from "@mui/material/Container";
import Paper from "@mui/material/Paper";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableContainer from "@mui/material/TableContainer";
import TableHead from "@mui/material/TableHead";
import TableRow from "@mui/material/TableRow";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import adminService from "services/adminService";
import AvailabilitySettings from "./AvailabilitySettings";
import OutreachPanel from "./outreach";
import DeleteUserDialog from "./DeleteUserDialog";
import { inputSx } from "./Field";
import { EMPTY, describeSubscription, describeWorkspace, formatDate, pluralize } from "./format";

const SEARCH_DELAY_MS = 350;

function deletionSummary(email, deleted) {
  const parts = [];
  if (deleted.workspace) {
    parts.push(`workspace with ${pluralize(deleted.accounts, "account")} and ${pluralize(deleted.holdings, "holding")}`);
  }
  parts.push("profile", "sign-in account");
  return `Deleted ${email}: removed their ${parts.join(", ")}.`;
}

function Secondary({ children }) {
  return children ? (
    <Typography variant="caption" color="text.secondary" component="div">
      {children}
    </Typography>
  ) : null;
}

Secondary.propTypes = { children: PropTypes.node };

function UserRow({ user, onDelete }) {
  const subscription = describeSubscription(user.subscription);
  const workspace = describeWorkspace(user.workspace);
  return (
    <TableRow hover>
      <TableCell>
        <Typography variant="body2" sx={{ fontWeight: 600 }}>
          {user.email || EMPTY}
        </Typography>
        <Secondary>{user.name}</Secondary>
        <Secondary>{user.id}</Secondary>
      </TableCell>
      <TableCell>{user.provider || EMPTY}</TableCell>
      <TableCell>{formatDate(user.createdAt)}</TableCell>
      <TableCell>{formatDate(user.lastSignInAt)}</TableCell>
      <TableCell>
        <Typography variant="body2" sx={{ textTransform: "capitalize" }}>
          {workspace.label}
        </Typography>
        <Secondary>{workspace.detail}</Secondary>
      </TableCell>
      <TableCell>
        <Chip size="small" label={subscription.label} color={subscription.color} />
        <Secondary>{subscription.detail}</Secondary>
      </TableCell>
      <TableCell align="right">
        {user.protected ? (
          <Chip size="small" variant="outlined" label="Protected" />
        ) : (
          <Button size="small" sx={{ color: "#b91c1c" }} onClick={() => onDelete(user)} aria-label={`Delete ${user.email}`}>
            Delete
          </Button>
        )}
      </TableCell>
    </TableRow>
  );
}

UserRow.propTypes = {
  user: PropTypes.object.isRequired,
  onDelete: PropTypes.func.isRequired,
};

export default function UsersPanel({ token, onExpired, onSignOut }) {
  const [query, setQuery] = useState("");
  const [data, setData] = useState({ users: [], total: 0, matched: 0, truncated: false });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [notice, setNotice] = useState(null);
  const [target, setTarget] = useState(null);
  const latestRequest = useRef(0);

  const load = useCallback(
    async (q) => {
      const request = ++latestRequest.current;
      setLoading(true);
      try {
        const result = await adminService.listUsers(token, { q });
        if (request !== latestRequest.current) return;
        setData(result);
        setLoadError("");
      } catch (error) {
        if (request !== latestRequest.current) return;
        if (error.status === 401) return onExpired(error.message);
        setLoadError(error.message);
      } finally {
        if (request === latestRequest.current) setLoading(false);
      }
    },
    [token, onExpired]
  );

  useEffect(() => {
    const timer = setTimeout(() => load(query.trim()), query.trim() ? SEARCH_DELAY_MS : 0);
    return () => clearTimeout(timer);
  }, [query, load]);

  const deleteUser = async (user, confirmEmail) => {
    let result;
    try {
      result = await adminService.deleteUser(token, { userId: user.id, confirmEmail });
    } catch (error) {
      if (error.status === 401) return onExpired(error.message);
      if (error.status === 404) {
        setTarget(null);
        setNotice({ severity: "warning", message: `${user.email} no longer exists. The list has been refreshed.` });
        load(query.trim());
        return;
      }
      throw error;
    }
    setTarget(null);
    setNotice({ severity: "success", message: deletionSummary(result.email || user.email, result.deleted || {}) });
    load(query.trim());
  };

  const { users, total, matched, truncated } = data;

  return (
    <Container maxWidth="xl" sx={{ py: 4 }}>
      <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 2, mb: 3, flexWrap: "wrap" }}>
        <Box>
          <Typography variant="h5" component="h1">
            Administration
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Stock Owner Report
          </Typography>
        </Box>
        <Button variant="outlined" onClick={onSignOut}>
          Sign out
        </Button>
      </Box>

      <AvailabilitySettings token={token} onExpired={onExpired} />
      <OutreachPanel token={token} onExpired={onExpired} />

      <Typography component="h2" variant="h6" sx={{ mb: 1 }}>Registered users</Typography>

      {notice && (
        <Alert severity={notice.severity} onClose={() => setNotice(null)} sx={{ mb: 2 }}>
          {notice.message}
        </Alert>
      )}
      {loadError && (
        <Alert
          severity="error"
          sx={{ mb: 2 }}
          action={
            <Button color="inherit" size="small" onClick={() => load(query.trim())}>
              Retry
            </Button>
          }
        >
          {loadError}
        </Alert>
      )}
      {truncated && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          There are more registered accounts than this panel can load. The oldest accounts may be missing.
        </Alert>
      )}

      <Box sx={{ display: "flex", gap: 2, alignItems: "center", mb: 2, flexWrap: "wrap" }}>
        <TextField
          type="search"
          placeholder="Search by email, name, user ID, phone or Stripe ID"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          size="small"
          sx={{ flex: "1 1 320px", maxWidth: 520, ...inputSx }}
          inputProps={{ "aria-label": "Search users" }}
        />
        <Button onClick={() => load(query.trim())} disabled={loading}>
          Refresh
        </Button>
        <Typography variant="body2" color="text.secondary" role="status">
          {loading ? "Loading…" : `Showing ${users.length} of ${matched} matching (${total} registered)`}
        </Typography>
      </Box>

      <TableContainer component={Paper} variant="outlined">
        <Table size="small" aria-label="Registered users">
          <TableHead>
            <TableRow>
              <TableCell>User</TableCell>
              <TableCell>Sign-in</TableCell>
              <TableCell>Registered</TableCell>
              <TableCell>Last sign-in</TableCell>
              <TableCell>Workspace</TableCell>
              <TableCell>Subscription</TableCell>
              <TableCell align="right">Actions</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {users.map((user) => (
              <UserRow key={user.id} user={user} onDelete={setTarget} />
            ))}
            {!loading && !users.length && (
              <TableRow>
                <TableCell colSpan={7} align="center" sx={{ py: 4 }}>
                  {query.trim() ? "No users match your search." : "No registered users."}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </TableContainer>
      {matched > users.length && (
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 1 }}>
          Only the newest {users.length} matches are shown. Narrow your search to find others.
        </Typography>
      )}

      {target && <DeleteUserDialog user={target} onCancel={() => setTarget(null)} onConfirm={deleteUser} />}
    </Container>
  );
}

UsersPanel.propTypes = {
  token: PropTypes.string.isRequired,
  onExpired: PropTypes.func.isRequired,
  onSignOut: PropTypes.func.isRequired,
};
