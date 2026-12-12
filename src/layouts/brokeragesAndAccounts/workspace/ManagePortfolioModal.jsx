import React, { useState } from "react";
import PropTypes from "prop-types";
import Dialog from "@mui/material/Dialog";
import DialogTitle from "@mui/material/DialogTitle";
import DialogContent from "@mui/material/DialogContent";
import DialogActions from "@mui/material/DialogActions";
import IconButton from "@mui/material/IconButton";
import CloseIcon from "@mui/icons-material/Close";
import Button from "@mui/material/Button";
import Typography from "@mui/material/Typography";
import Box from "@mui/material/Box";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableHead from "@mui/material/TableHead";
import TableRow from "@mui/material/TableRow";
import CircularProgress from "@mui/material/CircularProgress";
import { removeWorkspaceAccount } from "services/workspaceService";

const formatMoney = (value) => (value != null ? `$${Math.round(value).toLocaleString()}` : "N/A");

const exchangesOf = (account) =>
  [...new Set((account.holdings || []).map((holding) => holding.Market).filter(Boolean))].join(", ") ||
  "N/A";

export default function ManagePortfolioModal({
  open,
  onClose,
  onAddAccounts,
  brokerages,
  balancesLoading,
  workspace,
}) {
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");

  const rows = brokerages.flatMap((brokerage) =>
    brokerage.accounts.map((account) => ({ ...account, institutionName: brokerage.name }))
  );
  const knownValues = rows.map((row) => row.equitiesValue).filter((value) => value != null);
  const totalValue = knownValues.length > 0 ? knownValues.reduce((sum, value) => sum + value, 0) : null;

  const closeDeleteDialog = () => {
    if (deleting) return;
    setDeleteTarget(null);
    setDeleteError("");
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteError("");
    try {
      const result = await removeWorkspaceAccount(workspace.id, deleteTarget.workspaceAccountId);
      setDeleteTarget(null);
      // Deleting the final account returns the user to the empty-portfolio page,
      // which already offers an Upload a Portfolio button.
      if (!result.accounts?.length) onClose();
    } catch (e) {
      setDeleteError(e?.message || "Could not remove this account. Please try again.");
    } finally {
      setDeleting(false);
    }
  };

  return (
    <>
      <Dialog open={open} onClose={onClose} maxWidth="md" fullWidth>
        <DialogTitle sx={{ fontWeight: 700, fontSize: 18 }}>
          Manage Portfolio
          <IconButton
            aria-label="close"
            onClick={onClose}
            sx={{ position: "absolute", right: 12, top: 10, color: "#9CA3AF" }}
          >
            <CloseIcon sx={{ fontSize: 18 }} />
          </IconButton>
        </DialogTitle>
        <DialogContent sx={{ pt: 2.5 }}>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell sx={{ fontWeight: 700, fontSize: 11 }}>Financial Institution</TableCell>
                <TableCell sx={{ fontWeight: 700, fontSize: 11 }}>Account Name</TableCell>
                <TableCell sx={{ fontWeight: 700, fontSize: 11 }}>Exchange</TableCell>
                <TableCell sx={{ fontWeight: 700, fontSize: 11 }}>Holdings</TableCell>
                <TableCell sx={{ fontWeight: 700, fontSize: 11 }}>Market Value</TableCell>
                <TableCell sx={{ fontWeight: 700, fontSize: 11 }}>Actions</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((account) => (
                <TableRow key={account.workspaceAccountId || account.id}>
                  <TableCell sx={{ fontSize: 12.5 }}>{account.institutionName}</TableCell>
                  <TableCell sx={{ fontSize: 12.5 }}>{account.accountNumber || "N/A"}</TableCell>
                  <TableCell sx={{ fontSize: 12.5 }}>{exchangesOf(account)}</TableCell>
                  <TableCell sx={{ fontSize: 12.5 }}>{account.holdings?.length || 0}</TableCell>
                  <TableCell sx={{ fontSize: 12.5 }}>
                    {balancesLoading ? "Calculating..." : formatMoney(account.equitiesValue)}
                  </TableCell>
                  <TableCell>
                    <Button
                      size="small"
                      disabled={!account.workspaceAccountId}
                      onClick={() => setDeleteTarget(account)}
                      sx={{ textTransform: "none", minWidth: 0, px: 1.25, color: "#b91c1c" }}
                    >
                      Delete
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
              {rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={6} sx={{ fontSize: 12.5, color: "#6b7280", textAlign: "center", py: 3 }}>
                    No accounts remain in this portfolio.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
          <Box
            sx={{
              mt: 2,
              pt: 1.5,
              borderTop: "1px solid #d6d9de",
              display: "flex",
              justifyContent: "flex-end",
              gap: 1,
            }}
          >
            <Typography sx={{ fontSize: 13, fontWeight: 700, color: "#0d1b2a" }}>
              Total Portfolio Value:
            </Typography>
            <Typography sx={{ fontSize: 13, fontWeight: 700, color: "#0d1b2a" }}>
              {balancesLoading ? "Calculating..." : formatMoney(totalValue)}
            </Typography>
          </Box>
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 2, borderTop: "1px solid #d6d9de", justifyContent: "space-between" }}>
          <Button
            variant="contained"
            onClick={onAddAccounts}
            sx={{
              backgroundColor: "#0d1b2a",
              fontWeight: 600,
              textTransform: "uppercase",
              letterSpacing: 1,
              borderRadius: 0,
              "&:hover": { backgroundColor: "#1a3a5c" },
            }}
          >
            + Add Accounts
          </Button>
          <Button onClick={onClose} sx={{ textTransform: "none", fontWeight: 600 }}>
            Close
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={Boolean(deleteTarget)} onClose={closeDeleteDialog} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ fontWeight: 700, fontSize: 18 }}>Delete Account</DialogTitle>
        <DialogContent>
          {deleteTarget && (
            <Typography sx={{ fontSize: 13.5, color: "#4B5563", lineHeight: 1.7 }}>
              Are you sure you want to delete your {deleteTarget.accountNumber} account with{" "}
              {deleteTarget.institutionName}? All holdings and associated report data for this
              account will be permanently removed. This action cannot be undone.
            </Typography>
          )}
          {deleteError && (
            <Typography role="alert" sx={{ fontSize: 12.5, color: "#b91c1c", mt: 1.5 }}>
              {deleteError}
            </Typography>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 2 }}>
          <Button onClick={closeDeleteDialog} disabled={deleting} sx={{ textTransform: "none", fontWeight: 600 }}>
            Cancel
          </Button>
          <Button
            variant="contained"
            onClick={confirmDelete}
            disabled={deleting}
            startIcon={deleting ? <CircularProgress size={14} color="inherit" /> : null}
            sx={{
              backgroundColor: "#b91c1c",
              fontWeight: 600,
              textTransform: "uppercase",
              letterSpacing: 1,
              borderRadius: 0,
              "&:hover": { backgroundColor: "#991b1b" },
            }}
          >
            Remove from Portfolio
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}

ManagePortfolioModal.propTypes = {
  open: PropTypes.bool.isRequired,
  onClose: PropTypes.func.isRequired,
  onAddAccounts: PropTypes.func.isRequired,
  brokerages: PropTypes.arrayOf(
    PropTypes.shape({
      name: PropTypes.string,
      accounts: PropTypes.array,
    })
  ),
  balancesLoading: PropTypes.bool,
  workspace: PropTypes.shape({ id: PropTypes.string }),
};

ManagePortfolioModal.defaultProps = {
  brokerages: [],
  balancesLoading: false,
  workspace: null,
};
