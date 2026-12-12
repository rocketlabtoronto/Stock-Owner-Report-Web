import { useId, useState } from "react";
import PropTypes from "prop-types";
import { useNavigate } from "react-router-dom";
import { Box, Button, Card, Menu, MenuItem } from "@mui/material";
import KeyboardArrowDownIcon from "@mui/icons-material/KeyboardArrowDown";
import CustomTypography from "components/CustomTypography";
import DashboardLayout from "ui/LayoutContainers/DashboardLayout";
import DashboardNavbar from "ui/Navbars/DashboardNavbar";
import SignInModal from "layouts/brokeragesAndAccounts/workspace/SignInModal";
import { CHECKOUT_PATH } from "layouts/brokeragesAndAccounts/workspace/workspaceActions";
import { useAppStore } from "stores/store";
import { useAccount, useSubscription } from "stores/useSessionStore";
import { useWorkspaceStore } from "stores/useWorkspaceStore";
import workspaceService from "services/workspaceService";
import {
  exportFinancialReportToHtml,
  exportFinancialReportToPdf,
  exportFinancialReportToWord,
} from "services/pdfExportService";
import AccountSelector from "./AccountSelector";
import ProRataTable from "./ProRataTable";
import ReportingPeriod from "./ReportingPeriod";
import useFinancialStatement from "./useFinancialStatement";

const exporters = {
  Word: exportFinancialReportToWord,
  HTML: exportFinancialReportToHtml,
  PDF: exportFinancialReportToPdf,
};

export default function FinancialStatement({ report }) {
  const [exportAnchor, setExportAnchor] = useState(null);
  const [showExplanation, setShowExplanation] = useState(false);
  const explanationId = useId();
  // null while closed; otherwise the action to resume after sign-in (undefined for none).
  const [signIn, setSignIn] = useState(null);
  const navigate = useNavigate();
  const { loading, aggregatedData, allAccountsWithLogos, selectedAccount, selectAccount, reload } =
    useFinancialStatement(report);
  const signedIn = useAccount().status === "signedIn";
  // Guests and accounts without a subscription see the first rows only. Nothing is hidden
  // while the subscription is still being checked, so subscribers never see the paywall flash.
  const needsSubscription = useSubscription().status === "none";
  const paywallEnabled = needsSubscription && selectedAccount?.holdings?.length > 5;
  const workspace = useWorkspaceStore((state) => state.workspace);
  const hasRows = aggregatedData.rows.length > 0;
  const closeExportMenu = () => setExportAnchor(null);
  const handleSubscribe = () => navigate(CHECKOUT_PATH);
  const exportReport = (exporter) => {
    exporter({
      title: report.title,
      subtitle: report.subtitle,
      accountLabel: selectedAccount
        ? `${selectedAccount.brokerageName}${
            selectedAccount.accountNumber ? ` #${selectedAccount.accountNumber}` : ""
          }`
        : "All accounts",
      ...aggregatedData,
    });
    closeExportMenu();
  };

  // Only an Upload Portfolio workspace's own holdings can be edited; both
  // reports share the same saved holding record (useAppStore), so a save here
  // is reflected immediately on whichever report the user switches to next.
  const canEditShares = workspace?.workspace_type === "upload_portfolio";
  const handleSaveQuantity = async (holdingId, quantity) => {
    const result = await workspaceService.updateHoldingQuantity(workspace.id, holdingId, quantity);
    useAppStore.getState().updateHoldingQuantity(holdingId, result.holding.Quantity);
  };

  return (
    <DashboardLayout fillPage>
      <DashboardNavbar />
      <Card
        sx={{
          mt: 0.5,
          px: { xs: 1, sm: 2 },
          py: 0.5,
          background: "#ffffff",
          overflow: "hidden",
          borderRadius: 0,
          boxShadow: "none",
          border: "none",
          borderTop: "3px solid #0d1b2a",
          borderBottom: "1px solid #d6d9de",
          width: "100%",
          maxWidth: "100%",
          flex: 1,
          display: "flex",
          flexDirection: "column",
          position: "relative",
        }}
      >
        <Box
          sx={{
            pb: 0.5,
            mb: 0.5,
            borderBottom: "1px solid #d6d9de",
            display: "flex",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 0.5,
          }}
        >
          <CustomTypography
            component="h1"
            sx={{
              fontSize: 11,
              fontWeight: 700,
              letterSpacing: 3,
              color: "#4b5563",
              textTransform: "uppercase",
              mr: "auto",
            }}
          >
            {report.title}
          </CustomTypography>
          <Button
            size="small"
            aria-expanded={showExplanation}
            aria-controls={explanationId}
            onClick={() => setShowExplanation((shown) => !shown)}
            endIcon={
              <KeyboardArrowDownIcon
                sx={{ transform: showExplanation ? "rotate(180deg)" : undefined }}
              />
            }
            sx={{
              color: "#4b5563",
              fontSize: 12,
              px: 1,
              py: 0.5,
              "&:focus-visible": { outline: "2px solid currentColor" },
            }}
          >
            About this report
          </Button>
          <Button
            size="small"
            variant="outlined"
            onClick={(event) => setExportAnchor(event.currentTarget)}
            disabled={loading || !hasRows}
            endIcon={<KeyboardArrowDownIcon />}
            sx={{
              borderRadius: 0,
              borderColor: "#d6d9de",
              color: "#0d1b2a",
              textTransform: "none",
              fontSize: 12,
              fontWeight: 600,
              px: 1.5,
              py: 0.35,
              "&:hover": { borderColor: "#9ca3af", backgroundColor: "#f9fafb" },
            }}
          >
            Export
          </Button>
          <Menu
            anchorEl={exportAnchor}
            open={Boolean(exportAnchor)}
            onClose={closeExportMenu}
            anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
            transformOrigin={{ vertical: "top", horizontal: "right" }}
          >
            {Object.entries(exporters).map(([format, exporter]) => (
              <MenuItem key={format} onClick={() => exportReport(exporter)}>
                Export to {format}
              </MenuItem>
            ))}
          </Menu>
        </Box>
        {allAccountsWithLogos.length > 0 && (
          <Box
            sx={{
              mb: 1,
              display: "flex",
              alignItems: "center",
              flexWrap: "wrap",
              columnGap: 2,
              rowGap: 0.5,
            }}
          >
            <AccountSelector
              accounts={allAccountsWithLogos}
              selectedAccountId={selectedAccount?.id}
              onSelect={selectAccount}
            />
            {/* Blurred preview rows stay unnamed, so the per-company dates wait for a subscription. */}
            <ReportingPeriod
              rows={aggregatedData.rows}
              periodType={report.periodType}
              showBreakdown={!paywallEnabled}
            />
          </Box>
        )}
        <Box
          id={explanationId}
          role="region"
          aria-label="About this report"
          hidden={!showExplanation}
        >
          <CustomTypography
            variant="body2"
            sx={{
              mb: 1,
              fontSize: report.fontSize,
              fontWeight: 400,
              color: "#4B5563",
              lineHeight: 1.7,
            }}
          >
            {report.explanation}
          </CustomTypography>
        </Box>
        <ProRataTable
          loading={loading}
          data={aggregatedData}
          paywall={{
            enabled: paywallEnabled,
            signedIn,
            onSignIn: () => setSignIn({}),
            onSubscribe: handleSubscribe,
          }}
          editable={canEditShares}
          onSaveQuantity={handleSaveQuantity}
          onRetry={reload}
        />
      </Card>
      {signIn && (
        <SignInModal open onClose={() => setSignIn(null)} pendingAction={signIn.pendingAction} />
      )}
    </DashboardLayout>
  );
}

FinancialStatement.propTypes = { report: PropTypes.object.isRequired };
