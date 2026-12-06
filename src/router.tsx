import { createBrowserRouter } from 'react-router';
import { AppLayout } from './routes/AppLayout';
import { FullscreenLayout } from './routes/FullscreenLayout';
import { ProtectedRoute, RequirePermission } from './routes/ProtectedRoute';
import {
  DemoAccessRoute,
  LoginRoute,
  PublicSubmissionViewerRoute,
  RootRedirectRoute,
  SharedFormRoute,
  SharedProcessRoute
} from './routes/PublicRoutes';
import {
  ContractBuilderRoute,
  ContractFillerRoute,
  DashboardRoute,
  FormFillerRoute,
  FormReportRoute,
  InternalSubmissionViewerRoute,
  NotFoundPage,
  ProcessEditorRoute,
  ProcessReaderRoute,
  ReportBuilderRoute,
  UserManagementRoute
} from './routes/WorkspaceRoutes';

/**
 * Central React Router v7 (Data Mode) configuration created outside the React render tree.
 */
export const router = createBrowserRouter([
  { path: '/', element: <RootRedirectRoute /> },
  { path: '/login', element: <LoginRoute /> },
  { path: '/demo/:token', element: <DemoAccessRoute /> },
  { path: '/p/:slug', element: <SharedProcessRoute /> },
  { path: '/f/:slug', element: <SharedFormRoute /> },
  { path: '/f/:slug/s/:submissionId', element: <PublicSubmissionViewerRoute initialTab="form" /> },
  { path: '/f/:slug/r/:submissionId', element: <PublicSubmissionViewerRoute initialTab="report" /> },
  { path: '/s/:submissionId', element: <PublicSubmissionViewerRoute initialTab="form" /> },
  { path: '/r/:submissionId', element: <PublicSubmissionViewerRoute initialTab="report" /> },
  {
    element: <ProtectedRoute />,
    children: [
      {
        element: <AppLayout />,
        children: [
          { path: '/processes', element: <DashboardRoute viewMode="processes" /> },
          { path: '/processes/new', element: <ProcessEditorRoute isNew /> },
          { path: '/processes/:processId', element: <ProcessReaderRoute /> },
          { path: '/processes/:processId/edit', element: <ProcessEditorRoute /> },
          { path: '/submissions', element: <DashboardRoute viewMode="submissions" /> },
          {
            path: '/contracts',
            element: (
              <RequirePermission anyOf={['view_contracts', 'design_contracts']}>
                <DashboardRoute viewMode="contracts" contractsSubView="documents" />
              </RequirePermission>
            )
          },
          {
            path: '/contracts/templates',
            element: (
              <RequirePermission permission="design_contracts">
                <DashboardRoute viewMode="contracts" contractsSubView="templates" />
              </RequirePermission>
            )
          },
          {
            path: '/contracts/master-data',
            element: (
              <RequirePermission permission="design_contracts">
                <DashboardRoute viewMode="contracts" contractsSubView="master-data" />
              </RequirePermission>
            )
          },
          { path: '/reports', element: <DashboardRoute viewMode="reports" /> },
          {
            path: '/trash',
            element: (
              <RequirePermission allowAdminOrDesign>
                <DashboardRoute viewMode="trash" />
              </RequirePermission>
            )
          },
          { path: '/guide', element: <DashboardRoute viewMode="guide" /> },
          { path: '/users', element: <UserManagementRoute /> }
        ]
      },
      {
        element: <FullscreenLayout />,
        children: [
          { path: '/forms/:formId/edit', element: <ProcessEditorRoute isStandaloneForm /> },
          { path: '/forms/:formId/fill', element: <FormFillerRoute /> },
          { path: '/submissions/:submissionId', element: <InternalSubmissionViewerRoute /> },
          { path: '/submissions/:submissionId/report', element: <FormReportRoute /> }
        ]
      },
      // Edge-to-edge fullscreen authoring shells (manage their own fixed inset-0 layout)
      {
        path: '/contracts/new',
        element: (
          <RequirePermission permission="create_contract">
            <ContractFillerRoute />
          </RequirePermission>
        )
      },
      {
        path: '/contracts/records/:recordId',
        element: (
          <RequirePermission permission="view_contracts">
            <ContractFillerRoute />
          </RequirePermission>
        )
      },
      {
        path: '/contracts/templates/new',
        element: (
          <RequirePermission permission="design_contracts">
            <ContractBuilderRoute />
          </RequirePermission>
        )
      },
      {
        path: '/contracts/templates/:templateId',
        element: (
          <RequirePermission permission="design_contracts">
            <ContractBuilderRoute />
          </RequirePermission>
        )
      },
      { path: '/reports/new', element: <ReportBuilderRoute /> },
      { path: '/reports/:reportId/edit', element: <ReportBuilderRoute /> }
    ]
  },
  { path: '*', element: <NotFoundPage /> }
]);
