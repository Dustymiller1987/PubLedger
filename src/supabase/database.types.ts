import type { PubRole } from "../domain/pub-context.js";

type Table<Row, Insert> = {
  Row: Row;
  Insert: Insert;
  Update: Partial<Insert>;
  Relationships: [];
};

type PubRow = {
  id: string;
  legal_name: string;
  organization_id: string;
  vat_registration_number: string | null;
  paye_reference: string | null;
  created_at: string;
};

type PubMembershipRow = {
  pub_id: string;
  user_id: string;
  role: PubRole;
  created_at: string;
};

type PubDocumentSettingsRow = {
  pub_id: string;
  trading_name: string | null;
  business_address: string;
  contact_email: string;
  contact_phone: string;
  website: string;
  invoice_prefix: string;
  catering_invoices_enabled: boolean;
  invoice_template: "classic" | "modern";
  invoice_brand_color: string;
  payslip_template: "classic" | "modern";
  payslip_brand_color: string;
  updated_at: string;
};

type ShadowTrialEntryRow = {
  id: string;
  pub_id: string;
  created_by: string;
  reference: string;
  entry_date: string;
  category: string;
  entry_type: "income" | "expense";
  payment_method: "Cash" | "Card" | "Bank transfer" | "Other";
  workspace_amount_pence: number;
  other_tool_amount_pence: number | null;
  created_at: string;
};

type ShadowTrialFeedbackRow = {
  id: string;
  pub_id: string;
  created_by: string;
  area: string;
  outcome: string;
  ease: number;
  created_at: string;
};

type ShadowVatTransactionRow = {
  id: string;
  pub_id: string;
  created_by: string;
  transaction_id: string;
  tax_point_date: string;
  kind: "sale" | "purchase" | "eu-acquisition" | "eu-dispatch" | "outside-scope";
  amount_pence: number;
  amount_basis: "gross" | "net";
  vat_rate_basis_points: number;
  outside_scope_box: "box6" | "box7" | "exclude" | null;
  recoverable_vat_basis_points: number | null;
  created_at: string;
};

type PortalEmployeeRow = {
  id: string;
  pub_id: string;
  auth_user_id: string | null;
  full_name: string;
  work_email: string;
  job_title: string;
  employee_reference: string;
  is_active: boolean;
  created_by: string;
  created_at: string;
};

type PortalShiftRow = {
  id: string;
  pub_id: string;
  employee_id: string;
  shift_date: string;
  starts_at: string;
  ends_at: string;
  break_minutes: number;
  actual_hours: number | null;
  employee_reported_hours: number | null;
  hours_submitted_at: string | null;
  published: boolean;
  created_by: string;
  created_at: string;
};

type PortalPayslipRow = {
  id: string;
  pub_id: string;
  employee_id: string;
  period_start: string;
  period_end: string;
  pay_date: string;
  gross_pay_pence: number;
  tax_deducted_pence: number;
  ni_deducted_pence: number;
  pension_deducted_pence: number;
  other_deductions_pence: number;
  net_pay_pence: number;
  published: boolean;
  created_by: string;
  created_at: string;
};

export interface Database {
  public: {
    Tables: {
      pubs: Table<
        PubRow,
        Pick<PubRow, "organization_id" | "legal_name"> &
          Partial<Pick<PubRow, "id" | "vat_registration_number" | "paye_reference" | "created_at">>
      >;
      pub_memberships: Table<
        PubMembershipRow,
        Pick<PubMembershipRow, "pub_id" | "user_id" | "role"> &
          Partial<Pick<PubMembershipRow, "created_at">>
      >;
      pub_document_settings: Table<
        PubDocumentSettingsRow,
        Omit<PubDocumentSettingsRow, "updated_at"> &
          Partial<Pick<PubDocumentSettingsRow, "updated_at">>
      >;
      shadow_trial_entries: Table<
        ShadowTrialEntryRow,
        Omit<ShadowTrialEntryRow, "id" | "created_at"> &
          Partial<Pick<ShadowTrialEntryRow, "id" | "created_at">>
      >;
      shadow_trial_feedback: Table<
        ShadowTrialFeedbackRow,
        Omit<ShadowTrialFeedbackRow, "id" | "created_at"> &
          Partial<Pick<ShadowTrialFeedbackRow, "id" | "created_at">>
      >;
      shadow_vat_transactions: Table<
        ShadowVatTransactionRow,
        Omit<ShadowVatTransactionRow, "id" | "created_at"> &
          Partial<Pick<ShadowVatTransactionRow, "id" | "created_at">>
      >;
      portal_employees: Table<
        PortalEmployeeRow,
        Omit<PortalEmployeeRow, "id" | "auth_user_id" | "created_at" | "is_active"> &
          Partial<Pick<PortalEmployeeRow, "id" | "auth_user_id" | "created_at" | "is_active">>
      >;
      portal_shifts: Table<
        PortalShiftRow,
        Omit<PortalShiftRow, "id" | "created_at" | "employee_reported_hours" | "hours_submitted_at"> &
          Partial<Pick<PortalShiftRow, "id" | "created_at" | "employee_reported_hours" | "hours_submitted_at">>
      >;
      portal_payslips: Table<
        PortalPayslipRow,
        Omit<PortalPayslipRow, "id" | "net_pay_pence" | "created_at"> &
          Partial<Pick<PortalPayslipRow, "id" | "net_pay_pence" | "created_at">>
      >;
    };
    Views: Record<string, never>;
    Functions: {
      create_pub_workspace: {
        Args: {
          p_legal_name: string;
          p_vat_registration_number?: string | null;
          p_paye_reference?: string | null;
          p_trading_name?: string | null;
          p_business_address?: string;
          p_contact_email?: string;
          p_contact_phone?: string;
          p_website?: string;
          p_invoice_prefix?: string;
          p_catering_invoices_enabled?: boolean;
          p_invoice_template?: "classic" | "modern";
          p_invoice_brand_color?: string;
          p_payslip_template?: "classic" | "modern";
          p_payslip_brand_color?: string;
        };
        Returns: string;
      };
      update_pub_document_profile: {
        Args: {
          p_pub_id: string;
          p_legal_name: string;
          p_vat_registration_number: string | null;
          p_paye_reference: string | null;
          p_trading_name: string | null;
          p_business_address: string;
          p_contact_email: string;
          p_contact_phone: string;
          p_website: string;
          p_invoice_prefix: string;
          p_catering_invoices_enabled: boolean;
          p_invoice_template: "classic" | "modern";
          p_invoice_brand_color: string;
          p_payslip_template: "classic" | "modern";
          p_payslip_brand_color: string;
        };
        Returns: boolean;
      };
      claim_employee_portal_access: {
        Args: Record<PropertyKey, never>;
        Returns: string;
      };
      submit_employee_hours: {
        Args: {
          p_shift_id: string;
          p_actual_hours: number;
        };
        Returns: boolean;
      };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
}

export type {
  PubRow,
  PubMembershipRow,
  PubDocumentSettingsRow,
  ShadowTrialEntryRow,
  ShadowTrialFeedbackRow,
  ShadowVatTransactionRow,
  PortalEmployeeRow,
  PortalShiftRow,
  PortalPayslipRow,
};
