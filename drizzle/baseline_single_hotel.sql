--
-- PostgreSQL database dump
--


-- Dumped from database version 19.0
-- Dumped by pg_dump version 19.0

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: btree_gist; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA public;


--
-- Name: EXTENSION btree_gist; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON EXTENSION btree_gist IS 'support for indexing common datatypes in GiST';


--
-- Name: assert_booking_commit_integrity(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.assert_booking_commit_integrity() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE target_booking_id uuid; primary_guest_count integer; has_financials boolean;
BEGIN
  IF TG_TABLE_NAME = 'bookings' THEN
    target_booking_id := NEW."id";
  ELSIF TG_OP = 'DELETE' THEN
    target_booking_id := OLD."booking_id";
  ELSE
    target_booking_id := NEW."booking_id";
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "bookings" WHERE "id" = target_booking_id) THEN RETURN NULL; END IF;
  SELECT count(*) INTO primary_guest_count FROM "booking_guests"
    WHERE "booking_id" = target_booking_id AND "guest_role" = 'primary';
  SELECT EXISTS (SELECT 1 FROM "booking_financials" WHERE "booking_id" = target_booking_id) INTO has_financials;
  IF primary_guest_count <> 1 OR NOT has_financials THEN
    RAISE EXCEPTION 'A booking must commit with exactly one primary guest and a financial snapshot';
  END IF;
  RETURN NULL;
END;
$$;


--
-- Name: assert_booking_financial_totals(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.assert_booking_financial_totals() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE target_booking_id uuid; financial_row "booking_financials"%ROWTYPE;
DECLARE rooms_total numeric(14,2); discounts_total numeric(14,2); taxes_total numeric(14,2); charges_total numeric(14,2);
BEGIN
  IF TG_TABLE_NAME = 'booking_financials' THEN
    target_booking_id := CASE WHEN TG_OP = 'DELETE' THEN OLD."booking_id" ELSE NEW."booking_id" END;
  ELSE
    target_booking_id := CASE WHEN TG_OP = 'DELETE' THEN OLD."booking_id" ELSE NEW."booking_id" END;
  END IF;
  SELECT * INTO financial_row FROM "booking_financials" WHERE "booking_id" = target_booking_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT
    COALESCE(sum("line_total") FILTER (WHERE "charge_type" = 'room'),0),
    COALESCE(sum("line_total") FILTER (WHERE "charge_type" = 'discount'),0),
    COALESCE(sum("line_total") FILTER (WHERE "charge_type" = 'tax'),0),
    COALESCE(sum("line_total") FILTER (WHERE "charge_type" IN ('fee','extra')),0)
  INTO rooms_total, discounts_total, taxes_total, charges_total
  FROM "booking_price_lines" WHERE "booking_id" = target_booking_id;
  IF rooms_total <> financial_row."room_subtotal" OR discounts_total <> financial_row."discount_total"
    OR taxes_total <> financial_row."tax_total" OR charges_total <> financial_row."additional_charges_total" THEN
    RAISE EXCEPTION 'Booking price lines do not reconcile with the financial snapshot';
  END IF;
  RETURN NULL;
END;
$$;


--
-- Name: enforce_booking_allocation_dates(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.enforce_booking_allocation_dates() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE booking_check_in date; booking_check_out date;
BEGIN
  IF TG_TABLE_NAME = 'booking_rooms' THEN
    SELECT "check_in", "check_out" INTO booking_check_in, booking_check_out FROM "bookings" WHERE "id" = NEW."booking_id";
    IF booking_check_in IS NULL OR NEW."check_in" <> booking_check_in OR NEW."check_out" <> booking_check_out THEN
      RAISE EXCEPTION 'Room allocation dates must match its booking';
    END IF;
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM "booking_rooms" br WHERE br."booking_id" = NEW."id" AND (br."check_in" <> NEW."check_in" OR br."check_out" <> NEW."check_out")) THEN
    RAISE EXCEPTION 'Booking dates cannot change while allocated rooms exist';
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: prevent_hotel_profile_delete(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.prevent_hotel_profile_delete() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'The singleton hotel profile cannot be deleted';
END;
$$;


--
-- Name: refresh_payment_refund_status(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.refresh_payment_refund_status() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE target_payment_id uuid; paid_amount numeric(14,2); refunded_amount numeric(14,2);
BEGIN
  target_payment_id := CASE WHEN TG_OP = 'DELETE' THEN OLD."payment_id" ELSE NEW."payment_id" END;
  SELECT "amount" INTO paid_amount FROM "payments" WHERE "id" = target_payment_id FOR UPDATE;
  SELECT COALESCE(sum("amount"),0) INTO refunded_amount FROM "refunds"
    WHERE "payment_id" = target_payment_id AND "status" = 'succeeded';
  IF refunded_amount > 0 THEN
    UPDATE "payments" SET "status" = CASE WHEN refunded_amount >= paid_amount THEN 'refunded' ELSE 'partially_refunded' END,
      "updated_at" = now() WHERE "id" = target_payment_id AND "status" IN ('successful','partially_refunded','refunded');
  ELSE
    UPDATE "payments" SET "status" = 'successful', "updated_at" = now()
      WHERE "id" = target_payment_id AND "status" IN ('partially_refunded','refunded');
  END IF;
  RETURN NULL;
END;
$$;


--
-- Name: release_expired_booking_holds(timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.release_expired_booking_holds(p_as_of timestamp with time zone DEFAULT now()) RETURNS integer
    LANGUAGE plpgsql
    AS $$
DECLARE released_count integer;
BEGIN
  UPDATE "booking_rooms" br SET "allocation_status" = 'released', "released_at" = p_as_of
  FROM "bookings" b
  WHERE br."booking_id" = b."id" AND br."allocation_status" = 'held'
    AND b."status" IN ('hold','pending_payment') AND b."hold_expires_at" <= p_as_of;
  GET DIAGNOSTICS released_count = ROW_COUNT;
  UPDATE "bookings" SET "status" = 'expired', "updated_at" = p_as_of
  WHERE "status" IN ('hold','pending_payment') AND "hold_expires_at" <= p_as_of;
  RETURN released_count;
END;
$$;


--
-- Name: validate_refund_amount(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.validate_refund_amount() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE payment_amount numeric(14,2); payment_currency char(3); existing_refunds numeric(14,2);
BEGIN
  SELECT "amount", "currency_code" INTO payment_amount, payment_currency
    FROM "payments" WHERE "id" = NEW."payment_id" FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Refund payment does not exist'; END IF;
  IF NEW."currency_code" <> payment_currency THEN RAISE EXCEPTION 'Refund currency must match its payment'; END IF;
  SELECT COALESCE(sum("amount"),0) INTO existing_refunds FROM "refunds"
    WHERE "payment_id" = NEW."payment_id" AND "status" <> 'failed'
      AND (TG_OP = 'INSERT' OR "id" <> NEW."id");
  IF NEW."status" <> 'failed' AND existing_refunds + NEW."amount" > payment_amount THEN
    RAISE EXCEPTION 'Refund total cannot exceed the original payment amount';
  END IF;
  RETURN NEW;
END;
$$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: amenities; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.amenities (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name character varying(100) NOT NULL,
    category character varying(60) NOT NULL,
    description text DEFAULT ''::text NOT NULL,
    icon_key character varying(80),
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: audit_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.audit_logs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    actor_user_id uuid,
    action character varying(100) NOT NULL,
    entity_type character varying(80) NOT NULL,
    entity_id uuid,
    before_data jsonb,
    after_data jsonb,
    request_id character varying(100),
    ip_address inet,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: auth_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.auth_sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    refresh_token_hash text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    last_used_at timestamp with time zone,
    revoked_at timestamp with time zone,
    rotated_to_session_id uuid,
    ip_address inet,
    user_agent text,
    CONSTRAINT auth_sessions_check CHECK ((expires_at > created_at))
);


--
-- Name: booking_cancellations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.booking_cancellations (
    id uuid DEFAULT gen_random_uuid() CONSTRAINT booking_cancellations_id_not_null1 NOT NULL,
    booking_id uuid CONSTRAINT booking_cancellations_booking_id_not_null1 NOT NULL,
    requested_by character varying(20) DEFAULT 'guest'::character varying CONSTRAINT booking_cancellations_requested_by_not_null1 NOT NULL,
    reason text CONSTRAINT booking_cancellations_reason_not_null1 NOT NULL,
    status character varying(24) DEFAULT 'requested'::character varying CONSTRAINT booking_cancellations_status_not_null1 NOT NULL,
    refund_amount numeric(14,2) DEFAULT 0 NOT NULL,
    currency_code character(3) DEFAULT 'NGN'::bpchar NOT NULL,
    reviewed_by uuid,
    requested_at timestamp with time zone DEFAULT now() CONSTRAINT booking_cancellations_requested_at_not_null1 NOT NULL,
    reviewed_at timestamp with time zone,
    CONSTRAINT booking_cancellations_refund_amount_check CHECK ((refund_amount >= (0)::numeric)),
    CONSTRAINT booking_cancellations_requested_by_check1 CHECK (((requested_by)::text = ANY ((ARRAY['guest'::character varying, 'staff'::character varying, 'system'::character varying])::text[]))),
    CONSTRAINT booking_cancellations_status_check1 CHECK (((status)::text = ANY ((ARRAY['requested'::character varying, 'approved'::character varying, 'declined'::character varying, 'completed'::character varying])::text[])))
);


--
-- Name: booking_financials; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.booking_financials (
    booking_id uuid NOT NULL,
    currency_code character(3) NOT NULL,
    room_subtotal numeric(14,2) NOT NULL,
    discount_total numeric(14,2) DEFAULT 0 NOT NULL,
    tax_total numeric(14,2) DEFAULT 0 NOT NULL,
    additional_charges_total numeric(14,2) DEFAULT 0 NOT NULL,
    grand_total numeric(14,2) NOT NULL,
    is_finalized boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT booking_financials_additional_charges_total_check CHECK ((additional_charges_total >= (0)::numeric)),
    CONSTRAINT booking_financials_discount_total_check CHECK ((discount_total >= (0)::numeric)),
    CONSTRAINT booking_financials_grand_total_check CHECK ((grand_total >= (0)::numeric)),
    CONSTRAINT booking_financials_room_subtotal_check CHECK ((room_subtotal >= (0)::numeric)),
    CONSTRAINT booking_financials_tax_total_check CHECK ((tax_total >= (0)::numeric)),
    CONSTRAINT booking_financials_total_matches_components CHECK (((discount_total <= room_subtotal) AND (grand_total = (((room_subtotal - discount_total) + tax_total) + additional_charges_total))))
);


--
-- Name: booking_guests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.booking_guests (
    booking_id uuid NOT NULL,
    guest_id uuid NOT NULL,
    guest_role character varying(20) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT booking_guests_guest_role_check CHECK (((guest_role)::text = ANY ((ARRAY['primary'::character varying, 'adult'::character varying, 'child'::character varying])::text[])))
);


--
-- Name: booking_price_lines; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.booking_price_lines (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    booking_id uuid NOT NULL,
    booking_room_id uuid,
    charge_type character varying(20) NOT NULL,
    description character varying(180) NOT NULL,
    service_date date,
    quantity numeric(12,3) DEFAULT 1 NOT NULL,
    unit_amount numeric(14,2) NOT NULL,
    line_total numeric(14,2) NOT NULL,
    currency_code character(3) NOT NULL,
    tax_rate numeric(7,4),
    source_room_rate_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT booking_price_line_total_matches_quantity CHECK ((line_total = round((quantity * unit_amount), 2))),
    CONSTRAINT booking_price_lines_charge_type_check CHECK (((charge_type)::text = ANY ((ARRAY['room'::character varying, 'tax'::character varying, 'discount'::character varying, 'fee'::character varying, 'extra'::character varying])::text[]))),
    CONSTRAINT booking_price_lines_line_total_check CHECK ((line_total >= (0)::numeric)),
    CONSTRAINT booking_price_lines_quantity_check CHECK ((quantity > (0)::numeric)),
    CONSTRAINT booking_price_lines_unit_amount_check CHECK ((unit_amount >= (0)::numeric))
);


--
-- Name: booking_rooms; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.booking_rooms (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    booking_id uuid CONSTRAINT booking_rooms_booking_id_not_null1 NOT NULL,
    room_id uuid NOT NULL,
    check_in date NOT NULL,
    check_out date NOT NULL,
    allocation_status character varying(16) NOT NULL,
    assigned_at timestamp with time zone DEFAULT now() CONSTRAINT booking_rooms_assigned_at_not_null1 NOT NULL,
    released_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT booking_rooms_allocation_status_check CHECK (((allocation_status)::text = ANY ((ARRAY['held'::character varying, 'confirmed'::character varying, 'checked_in'::character varying, 'released'::character varying])::text[]))),
    CONSTRAINT booking_rooms_check CHECK ((check_out > check_in))
);


--
-- Name: booking_status_history; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.booking_status_history (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    booking_id uuid NOT NULL,
    old_status character varying(24),
    new_status character varying(24) NOT NULL,
    reason text,
    changed_by uuid,
    changed_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: bookings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.bookings (
    id uuid DEFAULT gen_random_uuid() CONSTRAINT bookings_id_not_null1 NOT NULL,
    booking_reference character varying(24) NOT NULL,
    room_type_id uuid CONSTRAINT bookings_room_type_id_not_null1 NOT NULL,
    guest_name character varying(160) CONSTRAINT bookings_guest_name_not_null1 NOT NULL,
    email character varying(254) CONSTRAINT bookings_email_not_null1 NOT NULL,
    phone character varying(32) CONSTRAINT bookings_phone_not_null1 NOT NULL,
    check_in date CONSTRAINT bookings_check_in_not_null1 NOT NULL,
    check_out date CONSTRAINT bookings_check_out_not_null1 NOT NULL,
    room_count smallint DEFAULT 1 CONSTRAINT bookings_room_count_not_null1 NOT NULL,
    adult_count smallint DEFAULT 1 NOT NULL,
    child_count smallint DEFAULT 0 NOT NULL,
    source character varying(24) DEFAULT 'website'::character varying NOT NULL,
    status character varying(24) DEFAULT 'requested'::character varying CONSTRAINT bookings_status_not_null1 NOT NULL,
    special_requests text,
    hold_expires_at timestamp with time zone,
    checked_in_at timestamp with time zone,
    checked_out_at timestamp with time zone,
    cancelled_at timestamp with time zone,
    cancellation_reason text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() CONSTRAINT bookings_created_at_not_null1 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() CONSTRAINT bookings_updated_at_not_null1 NOT NULL,
    CONSTRAINT bookings_adult_count_check CHECK ((adult_count > 0)),
    CONSTRAINT bookings_check CHECK ((check_out > check_in)),
    CONSTRAINT bookings_check1 CHECK (((((status)::text = ANY ((ARRAY['hold'::character varying, 'pending_payment'::character varying])::text[])) AND (hold_expires_at IS NOT NULL)) OR ((status)::text <> ALL ((ARRAY['hold'::character varying, 'pending_payment'::character varying])::text[])))),
    CONSTRAINT bookings_child_count_check CHECK ((child_count >= 0)),
    CONSTRAINT bookings_room_count_check CHECK ((room_count > 0)),
    CONSTRAINT bookings_source_check CHECK (((source)::text = ANY ((ARRAY['website'::character varying, 'walk_in'::character varying, 'phone'::character varying, 'staff'::character varying, 'other'::character varying])::text[]))),
    CONSTRAINT bookings_status_check CHECK (((status)::text = ANY ((ARRAY['requested'::character varying, 'hold'::character varying, 'pending_payment'::character varying, 'confirmed'::character varying, 'checked_in'::character varying, 'checked_out'::character varying, 'cancelled'::character varying, 'expired'::character varying, 'no_show'::character varying])::text[])))
);


--
-- Name: guest_addresses; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.guest_addresses (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    guest_id uuid NOT NULL,
    address_type character varying(24) DEFAULT 'home'::character varying NOT NULL,
    line_1 character varying(200) NOT NULL,
    line_2 character varying(200),
    city character varying(120) NOT NULL,
    region character varying(120),
    postal_code character varying(20),
    country_code character(2) NOT NULL,
    is_default boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: guests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.guests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    first_name character varying(100) NOT NULL,
    last_name character varying(100) DEFAULT ''::character varying NOT NULL,
    email character varying(254),
    phone character varying(32),
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    date_of_birth date
);


--
-- Name: hotel_media; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.hotel_media (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    hotel_profile_id smallint DEFAULT 1 NOT NULL,
    media_type character varying(24) NOT NULL,
    url text NOT NULL,
    alt_text text DEFAULT ''::text NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT hotel_media_media_type_check CHECK (((media_type)::text = ANY ((ARRAY['hero'::character varying, 'gallery'::character varying])::text[])))
);


--
-- Name: hotel_profile; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.hotel_profile (
    id smallint DEFAULT 1 NOT NULL,
    name character varying(160) NOT NULL,
    slug character varying(180) NOT NULL,
    description text DEFAULT ''::text NOT NULL,
    address_line_1 character varying(200) NOT NULL,
    address_line_2 character varying(200),
    city character varying(120) NOT NULL,
    region character varying(120) NOT NULL,
    postal_code character varying(20),
    country_code character(2) NOT NULL,
    timezone character varying(64) NOT NULL,
    currency_code character(3) NOT NULL,
    email character varying(254),
    phone character varying(32),
    website_url text,
    logo_url text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT hotel_profile_country_code_check CHECK ((char_length(country_code) = 2)),
    CONSTRAINT hotel_profile_currency_code_check CHECK ((char_length(currency_code) = 3)),
    CONSTRAINT hotel_profile_id_check CHECK ((id = 1))
);


--
-- Name: housekeeping_tasks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.housekeeping_tasks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    room_id uuid NOT NULL,
    task_type character varying(24) NOT NULL,
    priority character varying(12) DEFAULT 'normal'::character varying NOT NULL,
    status character varying(16) DEFAULT 'open'::character varying NOT NULL,
    assigned_staff_id uuid,
    created_by uuid,
    scheduled_for timestamp with time zone,
    started_at timestamp with time zone,
    completed_at timestamp with time zone,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT housekeeping_tasks_check CHECK (((completed_at IS NULL) OR (started_at IS NULL) OR (completed_at >= started_at))),
    CONSTRAINT housekeeping_tasks_priority_check CHECK (((priority)::text = ANY ((ARRAY['low'::character varying, 'normal'::character varying, 'high'::character varying, 'urgent'::character varying])::text[]))),
    CONSTRAINT housekeeping_tasks_status_check CHECK (((status)::text = ANY ((ARRAY['open'::character varying, 'assigned'::character varying, 'in_progress'::character varying, 'completed'::character varying, 'cancelled'::character varying])::text[]))),
    CONSTRAINT housekeeping_tasks_task_type_check CHECK (((task_type)::text = ANY ((ARRAY['checkout_clean'::character varying, 'stayover_clean'::character varying, 'deep_clean'::character varying, 'inspection'::character varying, 'linen_change'::character varying, 'other'::character varying])::text[])))
);


--
-- Name: maintenance_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.maintenance_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    room_id uuid,
    location_description character varying(180) NOT NULL,
    category character varying(40) NOT NULL,
    priority character varying(12) DEFAULT 'normal'::character varying NOT NULL,
    status character varying(16) DEFAULT 'open'::character varying NOT NULL,
    description text NOT NULL,
    reported_by_user_id uuid,
    reported_by_guest_id uuid,
    assigned_staff_id uuid,
    reported_at timestamp with time zone DEFAULT now() NOT NULL,
    due_at timestamp with time zone,
    resolved_at timestamp with time zone,
    resolution_notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT maintenance_requests_priority_check CHECK (((priority)::text = ANY ((ARRAY['low'::character varying, 'normal'::character varying, 'high'::character varying, 'urgent'::character varying])::text[]))),
    CONSTRAINT maintenance_requests_status_check CHECK (((status)::text = ANY ((ARRAY['open'::character varying, 'assigned'::character varying, 'in_progress'::character varying, 'resolved'::character varying, 'cancelled'::character varying])::text[])))
);


--
-- Name: password_reset_tokens; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.password_reset_tokens (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    token_hash text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    used_at timestamp with time zone,
    requested_ip inet,
    CONSTRAINT password_reset_tokens_check CHECK ((expires_at > created_at))
);


--
-- Name: payment_gateway_configs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payment_gateway_configs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    provider_code character varying(24) NOT NULL,
    environment character varying(8) NOT NULL,
    is_enabled boolean DEFAULT false NOT NULL,
    display_order smallint DEFAULT 100 NOT NULL,
    public_key text,
    secret_key_ciphertext text,
    secret_key_nonce text,
    webhook_secret_ciphertext text,
    webhook_secret_nonce text,
    encryption_key_version smallint DEFAULT 1 NOT NULL,
    credential_status character varying(16) DEFAULT 'unconfigured'::character varying NOT NULL,
    last_validated_at timestamp with time zone,
    configured_by uuid,
    updated_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT payment_gateway_configs_check CHECK (((NOT is_enabled) OR ((secret_key_ciphertext IS NOT NULL) AND (secret_key_nonce IS NOT NULL)))),
    CONSTRAINT payment_gateway_configs_credential_status_check CHECK (((credential_status)::text = ANY ((ARRAY['unconfigured'::character varying, 'unchecked'::character varying, 'valid'::character varying, 'invalid'::character varying])::text[]))),
    CONSTRAINT payment_gateway_configs_encryption_key_version_check CHECK ((encryption_key_version > 0)),
    CONSTRAINT payment_gateway_configs_environment_check CHECK (((environment)::text = ANY ((ARRAY['test'::character varying, 'live'::character varying])::text[]))),
    CONSTRAINT payment_gateway_configs_provider_code_check CHECK (((provider_code)::text = ANY ((ARRAY['paystack'::character varying, 'flutterwave'::character varying, 'globalpay'::character varying, 'monnify'::character varying])::text[])))
);


--
-- Name: payment_transactions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payment_transactions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    payment_id uuid NOT NULL,
    refund_id uuid,
    gateway_config_id uuid,
    transaction_type character varying(16) NOT NULL,
    status character varying(16) NOT NULL,
    provider_transaction_reference character varying(180),
    idempotency_key character varying(180) NOT NULL,
    amount numeric(14,2) NOT NULL,
    currency_code character(3) NOT NULL,
    request_metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    response_metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    processed_at timestamp with time zone,
    CONSTRAINT payment_transactions_amount_check CHECK ((amount > (0)::numeric)),
    CONSTRAINT payment_transactions_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'succeeded'::character varying, 'failed'::character varying])::text[]))),
    CONSTRAINT payment_transactions_transaction_type_check CHECK (((transaction_type)::text = ANY ((ARRAY['authorize'::character varying, 'capture'::character varying, 'charge'::character varying, 'void'::character varying, 'refund'::character varying])::text[])))
);


--
-- Name: payment_webhook_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payment_webhook_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    gateway_config_id uuid NOT NULL,
    provider_event_id character varying(180) NOT NULL,
    signature_verified boolean DEFAULT false NOT NULL,
    payload_hash character(64) NOT NULL,
    payload jsonb NOT NULL,
    processing_status character varying(16) DEFAULT 'received'::character varying NOT NULL,
    received_at timestamp with time zone DEFAULT now() NOT NULL,
    processed_at timestamp with time zone,
    linked_transaction_id uuid,
    error_summary text,
    CONSTRAINT payment_webhook_events_processing_status_check CHECK (((processing_status)::text = ANY ((ARRAY['received'::character varying, 'processed'::character varying, 'failed'::character varying])::text[])))
);


--
-- Name: payments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payments (
    id uuid DEFAULT gen_random_uuid() CONSTRAINT payments_id_not_null1 NOT NULL,
    booking_id uuid CONSTRAINT payments_booking_id_not_null1 NOT NULL,
    payment_reference character varying(40) NOT NULL,
    gateway_config_id uuid,
    provider_code character varying(24),
    amount numeric(14,2) NOT NULL,
    currency_code character(3) DEFAULT 'NGN'::bpchar NOT NULL,
    method character varying(24) DEFAULT 'other'::character varying NOT NULL,
    status character varying(24) DEFAULT 'pending'::character varying CONSTRAINT payments_status_not_null1 NOT NULL,
    recorded_by uuid,
    received_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() CONSTRAINT payments_created_at_not_null1 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() CONSTRAINT payments_updated_at_not_null1 NOT NULL,
    CONSTRAINT payments_amount_check CHECK ((amount > (0)::numeric)),
    CONSTRAINT payments_method_check CHECK (((method)::text = ANY ((ARRAY['cash'::character varying, 'bank_transfer'::character varying, 'card'::character varying, 'other'::character varying])::text[]))),
    CONSTRAINT payments_status_check1 CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'successful'::character varying, 'failed'::character varying, 'voided'::character varying, 'partially_refunded'::character varying, 'refunded'::character varying])::text[])))
);


--
-- Name: permissions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.permissions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    permission_key character varying(100) CONSTRAINT permissions_key_not_null NOT NULL,
    description text DEFAULT ''::text NOT NULL
);


--
-- Name: rate_plans; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.rate_plans (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    code character varying(40) NOT NULL,
    name character varying(100) NOT NULL,
    cancellation_terms text DEFAULT ''::text NOT NULL,
    is_refundable boolean DEFAULT false NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: refunds; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.refunds (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    payment_id uuid NOT NULL,
    refund_reference character varying(40) NOT NULL,
    idempotency_key character varying(180) NOT NULL,
    amount numeric(14,2) NOT NULL,
    currency_code character(3) NOT NULL,
    reason text NOT NULL,
    status character varying(16) DEFAULT 'pending'::character varying NOT NULL,
    provider_reference character varying(180),
    initiated_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    completed_at timestamp with time zone,
    CONSTRAINT refunds_amount_check CHECK ((amount > (0)::numeric)),
    CONSTRAINT refunds_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'succeeded'::character varying, 'failed'::character varying])::text[])))
);


--
-- Name: role_permissions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.role_permissions (
    role_id uuid CONSTRAINT role_permissions_new_role_id_not_null NOT NULL,
    permission_id uuid CONSTRAINT role_permissions_new_permission_id_not_null NOT NULL
);


--
-- Name: roles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.roles (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name character varying(80) NOT NULL,
    code character varying(90) CONSTRAINT roles_slug_not_null NOT NULL,
    description text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: room_amenities; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.room_amenities (
    room_id uuid NOT NULL,
    amenity_id uuid NOT NULL,
    state character varying(16) NOT NULL,
    notes text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT room_amenities_state_check CHECK (((state)::text = ANY ((ARRAY['included'::character varying, 'excluded'::character varying])::text[])))
);


--
-- Name: room_rates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.room_rates (
    id uuid DEFAULT gen_random_uuid() CONSTRAINT room_type_rates_id_not_null NOT NULL,
    room_type_id uuid CONSTRAINT room_type_rates_room_type_id_not_null NOT NULL,
    name character varying(120) DEFAULT 'Standard rate'::character varying CONSTRAINT room_type_rates_name_not_null NOT NULL,
    nightly_rate numeric(14,2) CONSTRAINT room_type_rates_amount_naira_not_null NOT NULL,
    valid_from date CONSTRAINT room_type_rates_valid_from_not_null NOT NULL,
    valid_to date CONSTRAINT room_type_rates_valid_to_not_null NOT NULL,
    is_active boolean DEFAULT true CONSTRAINT room_type_rates_is_active_not_null NOT NULL,
    created_at timestamp with time zone DEFAULT now() CONSTRAINT room_type_rates_created_at_not_null NOT NULL,
    rate_plan_id uuid CONSTRAINT room_type_rates_rate_plan_id_not_null NOT NULL,
    currency_code character(3) DEFAULT 'NGN'::bpchar CONSTRAINT room_type_rates_currency_code_not_null NOT NULL,
    CONSTRAINT room_rates_amount_valid CHECK ((nightly_rate >= (0)::numeric)),
    CONSTRAINT room_rates_dates_valid CHECK ((valid_to > valid_from)),
    CONSTRAINT room_type_rates_amount_naira_check CHECK ((nightly_rate >= (0)::numeric)),
    CONSTRAINT room_type_rates_check CHECK ((valid_to > valid_from))
);


--
-- Name: room_status_history; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.room_status_history (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    room_id uuid NOT NULL,
    status_domain character varying(20) NOT NULL,
    old_status character varying(24),
    new_status character varying(24) NOT NULL,
    reason text,
    changed_by uuid,
    changed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT room_status_history_status_domain_check CHECK (((status_domain)::text = ANY ((ARRAY['operational'::character varying, 'housekeeping'::character varying])::text[])))
);


--
-- Name: room_type_amenities; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.room_type_amenities (
    room_type_id uuid NOT NULL,
    amenity_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: room_type_beds; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.room_type_beds (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    room_type_id uuid NOT NULL,
    bed_type character varying(32) NOT NULL,
    quantity smallint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT room_type_beds_quantity_check CHECK ((quantity > 0))
);


--
-- Name: room_types; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.room_types (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name character varying(120) NOT NULL,
    slug character varying(140) NOT NULL,
    description text DEFAULT ''::text NOT NULL,
    max_adults smallint DEFAULT 2 NOT NULL,
    max_children smallint DEFAULT 0 NOT NULL,
    size_sqft integer NOT NULL,
    default_nightly_rate numeric(14,2) CONSTRAINT room_types_base_rate_naira_not_null NOT NULL,
    image_url text DEFAULT ''::text NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    max_occupancy smallint DEFAULT 2 NOT NULL,
    currency_code character(3) DEFAULT 'NGN'::bpchar NOT NULL,
    gallery_images jsonb DEFAULT '[]'::jsonb NOT NULL,
    is_bookable boolean DEFAULT true NOT NULL,
    CONSTRAINT room_types_base_rate_naira_check CHECK ((default_nightly_rate >= (0)::numeric)),
    CONSTRAINT room_types_capacity_valid CHECK (((max_adults > 0) AND (max_children >= 0) AND (max_occupancy >= max_adults) AND (default_nightly_rate >= (0)::numeric))),
    CONSTRAINT room_types_max_adults_check CHECK ((max_adults > 0)),
    CONSTRAINT room_types_max_children_check CHECK ((max_children >= 0)),
    CONSTRAINT room_types_size_sqft_check CHECK ((size_sqft >= 0))
);


--
-- Name: rooms; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.rooms (
    id uuid DEFAULT gen_random_uuid() CONSTRAINT rooms_id_not_null1 NOT NULL,
    room_type_id uuid NOT NULL,
    room_number character varying(32) NOT NULL,
    floor character varying(32),
    operational_status character varying(24) DEFAULT 'operational'::character varying NOT NULL,
    housekeeping_status character varying(24) DEFAULT 'dirty'::character varying NOT NULL,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT rooms_housekeeping_status_check CHECK (((housekeeping_status)::text = ANY ((ARRAY['clean'::character varying, 'dirty'::character varying, 'in_progress'::character varying, 'inspected'::character varying])::text[]))),
    CONSTRAINT rooms_operational_status_check CHECK (((operational_status)::text = ANY ((ARRAY['operational'::character varying, 'out_of_service'::character varying, 'maintenance'::character varying])::text[])))
);


--
-- Name: site_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.site_settings (
    key character varying(120) CONSTRAINT site_settings_key_not_null1 NOT NULL,
    value jsonb DEFAULT '{}'::jsonb CONSTRAINT site_settings_value_not_null1 NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() CONSTRAINT site_settings_updated_at_not_null1 NOT NULL
);


--
-- Name: staff; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    first_name character varying(100) NOT NULL,
    last_name character varying(100) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    user_id uuid NOT NULL,
    employee_number character varying(32),
    job_title character varying(100),
    department character varying(80),
    employment_status character varying(16) DEFAULT 'active'::character varying NOT NULL,
    hired_at date,
    CONSTRAINT staff_employment_status_check CHECK (((employment_status)::text = ANY ((ARRAY['active'::character varying, 'on_leave'::character varying, 'terminated'::character varying])::text[])))
);


--
-- Name: super_administrator; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.super_administrator (
    slot smallint DEFAULT 1 NOT NULL,
    staff_id uuid NOT NULL,
    appointed_by uuid,
    appointed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT super_administrator_slot_check CHECK ((slot = 1))
);


--
-- Name: user_roles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_roles (
    user_id uuid NOT NULL,
    role_id uuid NOT NULL,
    granted_by uuid,
    granted_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone
);


--
-- Name: users; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.users (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    email character varying(254) NOT NULL,
    email_normalized character varying(254) NOT NULL,
    password_hash text NOT NULL,
    account_status character varying(16) DEFAULT 'invited'::character varying NOT NULL,
    email_verified_at timestamp with time zone,
    password_changed_at timestamp with time zone,
    failed_login_count smallint DEFAULT 0 NOT NULL,
    locked_until timestamp with time zone,
    mfa_enabled boolean DEFAULT false NOT NULL,
    mfa_secret_encrypted text,
    last_login_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT users_account_status_check CHECK (((account_status)::text = ANY ((ARRAY['invited'::character varying, 'active'::character varying, 'locked'::character varying, 'suspended'::character varying, 'disabled'::character varying])::text[]))),
    CONSTRAINT users_failed_login_count_check CHECK ((failed_login_count >= 0))
);


--
-- Name: amenities amenities_name_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.amenities
    ADD CONSTRAINT amenities_name_key UNIQUE (name);


--
-- Name: amenities amenities_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.amenities
    ADD CONSTRAINT amenities_pkey PRIMARY KEY (id);


--
-- Name: audit_logs audit_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_logs
    ADD CONSTRAINT audit_logs_pkey PRIMARY KEY (id);


--
-- Name: auth_sessions auth_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_sessions
    ADD CONSTRAINT auth_sessions_pkey PRIMARY KEY (id);


--
-- Name: auth_sessions auth_sessions_refresh_token_hash_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_sessions
    ADD CONSTRAINT auth_sessions_refresh_token_hash_key UNIQUE (refresh_token_hash);


--
-- Name: booking_cancellations booking_cancellations_pkey1; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.booking_cancellations
    ADD CONSTRAINT booking_cancellations_pkey1 PRIMARY KEY (id);


--
-- Name: booking_financials booking_financials_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.booking_financials
    ADD CONSTRAINT booking_financials_pkey PRIMARY KEY (booking_id);


--
-- Name: booking_guests booking_guests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.booking_guests
    ADD CONSTRAINT booking_guests_pkey PRIMARY KEY (booking_id, guest_id);


--
-- Name: booking_price_lines booking_price_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.booking_price_lines
    ADD CONSTRAINT booking_price_lines_pkey PRIMARY KEY (id);


--
-- Name: booking_rooms booking_rooms_booking_id_room_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.booking_rooms
    ADD CONSTRAINT booking_rooms_booking_id_room_id_key UNIQUE (booking_id, room_id);


--
-- Name: booking_rooms booking_rooms_no_overlapping_active_stays; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.booking_rooms
    ADD CONSTRAINT booking_rooms_no_overlapping_active_stays EXCLUDE USING gist (room_id WITH =, daterange(check_in, check_out, '[)'::text) WITH &&) WHERE (((allocation_status)::text = ANY ((ARRAY['held'::character varying, 'confirmed'::character varying, 'checked_in'::character varying])::text[])));


--
-- Name: booking_rooms booking_rooms_pkey1; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.booking_rooms
    ADD CONSTRAINT booking_rooms_pkey1 PRIMARY KEY (id);


--
-- Name: booking_status_history booking_status_history_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.booking_status_history
    ADD CONSTRAINT booking_status_history_pkey PRIMARY KEY (id);


--
-- Name: bookings bookings_booking_reference_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bookings
    ADD CONSTRAINT bookings_booking_reference_key UNIQUE (booking_reference);


--
-- Name: bookings bookings_pkey1; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bookings
    ADD CONSTRAINT bookings_pkey1 PRIMARY KEY (id);


--
-- Name: guest_addresses guest_addresses_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.guest_addresses
    ADD CONSTRAINT guest_addresses_pkey PRIMARY KEY (id);


--
-- Name: guests guests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.guests
    ADD CONSTRAINT guests_pkey PRIMARY KEY (id);


--
-- Name: hotel_media hotel_media_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hotel_media
    ADD CONSTRAINT hotel_media_pkey PRIMARY KEY (id);


--
-- Name: hotel_profile hotel_profile_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hotel_profile
    ADD CONSTRAINT hotel_profile_pkey PRIMARY KEY (id);


--
-- Name: hotel_profile hotel_profile_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hotel_profile
    ADD CONSTRAINT hotel_profile_slug_key UNIQUE (slug);


--
-- Name: housekeeping_tasks housekeeping_tasks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.housekeeping_tasks
    ADD CONSTRAINT housekeeping_tasks_pkey PRIMARY KEY (id);


--
-- Name: maintenance_requests maintenance_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.maintenance_requests
    ADD CONSTRAINT maintenance_requests_pkey PRIMARY KEY (id);


--
-- Name: password_reset_tokens password_reset_tokens_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.password_reset_tokens
    ADD CONSTRAINT password_reset_tokens_pkey PRIMARY KEY (id);


--
-- Name: password_reset_tokens password_reset_tokens_token_hash_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.password_reset_tokens
    ADD CONSTRAINT password_reset_tokens_token_hash_key UNIQUE (token_hash);


--
-- Name: payment_gateway_configs payment_gateway_configs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_gateway_configs
    ADD CONSTRAINT payment_gateway_configs_pkey PRIMARY KEY (id);


--
-- Name: payment_gateway_configs payment_gateway_configs_provider_code_environment_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_gateway_configs
    ADD CONSTRAINT payment_gateway_configs_provider_code_environment_key UNIQUE (provider_code, environment);


--
-- Name: payment_transactions payment_transactions_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_transactions
    ADD CONSTRAINT payment_transactions_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: payment_transactions payment_transactions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_transactions
    ADD CONSTRAINT payment_transactions_pkey PRIMARY KEY (id);


--
-- Name: payment_webhook_events payment_webhook_events_gateway_config_id_provider_event_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_webhook_events
    ADD CONSTRAINT payment_webhook_events_gateway_config_id_provider_event_id_key UNIQUE (gateway_config_id, provider_event_id);


--
-- Name: payment_webhook_events payment_webhook_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_webhook_events
    ADD CONSTRAINT payment_webhook_events_pkey PRIMARY KEY (id);


--
-- Name: payments payments_payment_reference_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_payment_reference_key UNIQUE (payment_reference);


--
-- Name: payments payments_pkey1; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_pkey1 PRIMARY KEY (id);


--
-- Name: permissions permissions_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.permissions
    ADD CONSTRAINT permissions_key_key UNIQUE (permission_key);


--
-- Name: permissions permissions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.permissions
    ADD CONSTRAINT permissions_pkey PRIMARY KEY (id);


--
-- Name: rate_plans rate_plans_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rate_plans
    ADD CONSTRAINT rate_plans_code_key UNIQUE (code);


--
-- Name: rate_plans rate_plans_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rate_plans
    ADD CONSTRAINT rate_plans_pkey PRIMARY KEY (id);


--
-- Name: refunds refunds_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.refunds
    ADD CONSTRAINT refunds_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: refunds refunds_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.refunds
    ADD CONSTRAINT refunds_pkey PRIMARY KEY (id);


--
-- Name: refunds refunds_refund_reference_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.refunds
    ADD CONSTRAINT refunds_refund_reference_key UNIQUE (refund_reference);


--
-- Name: role_permissions role_permissions_new_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.role_permissions
    ADD CONSTRAINT role_permissions_new_pkey PRIMARY KEY (role_id, permission_id);


--
-- Name: roles roles_code_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.roles
    ADD CONSTRAINT roles_code_unique UNIQUE (code);


--
-- Name: roles roles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.roles
    ADD CONSTRAINT roles_pkey PRIMARY KEY (id);


--
-- Name: room_amenities room_amenities_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.room_amenities
    ADD CONSTRAINT room_amenities_pkey PRIMARY KEY (room_id, amenity_id);


--
-- Name: room_rates room_rates_no_overlapping_periods; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.room_rates
    ADD CONSTRAINT room_rates_no_overlapping_periods EXCLUDE USING gist (room_type_id WITH =, rate_plan_id WITH =, daterange(valid_from, valid_to, '[)'::text) WITH &&) WHERE (is_active);


--
-- Name: room_status_history room_status_history_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.room_status_history
    ADD CONSTRAINT room_status_history_pkey PRIMARY KEY (id);


--
-- Name: room_type_amenities room_type_amenities_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.room_type_amenities
    ADD CONSTRAINT room_type_amenities_pkey PRIMARY KEY (room_type_id, amenity_id);


--
-- Name: room_type_beds room_type_beds_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.room_type_beds
    ADD CONSTRAINT room_type_beds_pkey PRIMARY KEY (id);


--
-- Name: room_type_beds room_type_beds_room_type_id_bed_type_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.room_type_beds
    ADD CONSTRAINT room_type_beds_room_type_id_bed_type_key UNIQUE (room_type_id, bed_type);


--
-- Name: room_rates room_type_rates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.room_rates
    ADD CONSTRAINT room_type_rates_pkey PRIMARY KEY (id);


--
-- Name: room_types room_types_name_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.room_types
    ADD CONSTRAINT room_types_name_unique UNIQUE (name);


--
-- Name: room_types room_types_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.room_types
    ADD CONSTRAINT room_types_pkey PRIMARY KEY (id);


--
-- Name: room_types room_types_slug_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.room_types
    ADD CONSTRAINT room_types_slug_unique UNIQUE (slug);


--
-- Name: rooms rooms_pkey1; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rooms
    ADD CONSTRAINT rooms_pkey1 PRIMARY KEY (id);


--
-- Name: rooms rooms_room_number_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rooms
    ADD CONSTRAINT rooms_room_number_key UNIQUE (room_number);


--
-- Name: site_settings site_settings_pkey1; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.site_settings
    ADD CONSTRAINT site_settings_pkey1 PRIMARY KEY (key);


--
-- Name: staff staff_employee_number_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff
    ADD CONSTRAINT staff_employee_number_unique UNIQUE (employee_number);


--
-- Name: staff staff_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff
    ADD CONSTRAINT staff_pkey PRIMARY KEY (id);


--
-- Name: staff staff_user_id_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff
    ADD CONSTRAINT staff_user_id_unique UNIQUE (user_id);


--
-- Name: super_administrator super_administrator_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.super_administrator
    ADD CONSTRAINT super_administrator_pkey PRIMARY KEY (slot);


--
-- Name: super_administrator super_administrator_staff_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.super_administrator
    ADD CONSTRAINT super_administrator_staff_id_key UNIQUE (staff_id);


--
-- Name: user_roles user_roles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_roles
    ADD CONSTRAINT user_roles_pkey PRIMARY KEY (user_id, role_id);


--
-- Name: users users_email_normalized_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_email_normalized_key UNIQUE (email_normalized);


--
-- Name: users users_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);


--
-- Name: audit_actor_time_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX audit_actor_time_idx ON public.audit_logs USING btree (actor_user_id, created_at);


--
-- Name: audit_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX audit_created_idx ON public.audit_logs USING btree (created_at);


--
-- Name: audit_entity_time_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX audit_entity_time_idx ON public.audit_logs USING btree (entity_type, entity_id, created_at);


--
-- Name: auth_sessions_user_expiry_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX auth_sessions_user_expiry_idx ON public.auth_sessions USING btree (user_id, expires_at);


--
-- Name: booking_guests_guest_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX booking_guests_guest_idx ON public.booking_guests USING btree (guest_id, booking_id);


--
-- Name: booking_price_lines_booking_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX booking_price_lines_booking_idx ON public.booking_price_lines USING btree (booking_id);


--
-- Name: booking_price_lines_room_date_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX booking_price_lines_room_date_idx ON public.booking_price_lines USING btree (booking_room_id, service_date);


--
-- Name: booking_rooms_booking_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX booking_rooms_booking_idx ON public.booking_rooms USING btree (booking_id);


--
-- Name: booking_rooms_room_dates_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX booking_rooms_room_dates_idx ON public.booking_rooms USING btree (room_id, check_in, check_out);


--
-- Name: booking_status_history_actor_time_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX booking_status_history_actor_time_idx ON public.booking_status_history USING btree (changed_by, changed_at);


--
-- Name: booking_status_history_booking_time_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX booking_status_history_booking_time_idx ON public.booking_status_history USING btree (booking_id, changed_at);


--
-- Name: bookings_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX bookings_created_at_idx ON public.bookings USING btree (created_at);


--
-- Name: bookings_status_dates_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX bookings_status_dates_idx ON public.bookings USING btree (status, check_in, check_out);


--
-- Name: guest_addresses_guest_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX guest_addresses_guest_idx ON public.guest_addresses USING btree (guest_id);


--
-- Name: guest_addresses_one_default_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX guest_addresses_one_default_idx ON public.guest_addresses USING btree (guest_id) WHERE is_default;


--
-- Name: guests_email_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX guests_email_idx ON public.guests USING btree (lower((email)::text)) WHERE (email IS NOT NULL);


--
-- Name: guests_phone_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX guests_phone_idx ON public.guests USING btree (phone) WHERE (phone IS NOT NULL);


--
-- Name: hotel_media_type_active_order_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX hotel_media_type_active_order_idx ON public.hotel_media USING btree (media_type, is_active, sort_order);


--
-- Name: housekeeping_room_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX housekeeping_room_created_idx ON public.housekeeping_tasks USING btree (room_id, created_at);


--
-- Name: housekeeping_staff_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX housekeeping_staff_status_idx ON public.housekeeping_tasks USING btree (assigned_staff_id, status);


--
-- Name: housekeeping_status_schedule_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX housekeeping_status_schedule_idx ON public.housekeeping_tasks USING btree (status, scheduled_for);


--
-- Name: maintenance_room_reported_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX maintenance_room_reported_idx ON public.maintenance_requests USING btree (room_id, reported_at);


--
-- Name: maintenance_staff_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX maintenance_staff_status_idx ON public.maintenance_requests USING btree (assigned_staff_id, status);


--
-- Name: maintenance_status_priority_due_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX maintenance_status_priority_due_idx ON public.maintenance_requests USING btree (status, priority, due_at);


--
-- Name: password_reset_user_expiry_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX password_reset_user_expiry_idx ON public.password_reset_tokens USING btree (user_id, expires_at);


--
-- Name: payment_transaction_gateway_ref_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX payment_transaction_gateway_ref_unique ON public.payment_transactions USING btree (gateway_config_id, provider_transaction_reference) WHERE (provider_transaction_reference IS NOT NULL);


--
-- Name: payment_transactions_payment_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payment_transactions_payment_created_idx ON public.payment_transactions USING btree (payment_id, created_at);


--
-- Name: payment_webhook_status_received_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payment_webhook_status_received_idx ON public.payment_webhook_events USING btree (processing_status, received_at);


--
-- Name: payments_booking_status_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payments_booking_status_created_idx ON public.payments USING btree (booking_id, status, created_at);


--
-- Name: refund_provider_reference_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX refund_provider_reference_unique ON public.refunds USING btree (provider_reference) WHERE (provider_reference IS NOT NULL);


--
-- Name: room_rates_type_plan_dates_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX room_rates_type_plan_dates_idx ON public.room_rates USING btree (room_type_id, rate_plan_id, valid_from, valid_to);


--
-- Name: room_status_history_actor_time_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX room_status_history_actor_time_idx ON public.room_status_history USING btree (changed_by, changed_at);


--
-- Name: room_status_history_room_time_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX room_status_history_room_time_idx ON public.room_status_history USING btree (room_id, changed_at);


--
-- Name: rooms_type_operational_housekeeping_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX rooms_type_operational_housekeeping_idx ON public.rooms USING btree (room_type_id, operational_status, housekeeping_status);


--
-- Name: user_roles_role_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX user_roles_role_idx ON public.user_roles USING btree (role_id, user_id);


--
-- Name: bookings booking_dates_match_allocations; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER booking_dates_match_allocations BEFORE UPDATE OF check_in, check_out ON public.bookings FOR EACH ROW EXECUTE FUNCTION public.enforce_booking_allocation_dates();


--
-- Name: booking_financials booking_financial_lines_reconcile; Type: TRIGGER; Schema: public; Owner: -
--

CREATE CONSTRAINT TRIGGER booking_financial_lines_reconcile AFTER INSERT OR DELETE OR UPDATE ON public.booking_financials DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.assert_booking_financial_totals();


--
-- Name: booking_financials booking_financials_required; Type: TRIGGER; Schema: public; Owner: -
--

CREATE CONSTRAINT TRIGGER booking_financials_required AFTER INSERT OR DELETE OR UPDATE ON public.booking_financials DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.assert_booking_commit_integrity();


--
-- Name: booking_guests booking_guest_links_preserve_primary; Type: TRIGGER; Schema: public; Owner: -
--

CREATE CONSTRAINT TRIGGER booking_guest_links_preserve_primary AFTER INSERT OR DELETE OR UPDATE ON public.booking_guests DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.assert_booking_commit_integrity();


--
-- Name: booking_price_lines booking_price_lines_reconcile; Type: TRIGGER; Schema: public; Owner: -
--

CREATE CONSTRAINT TRIGGER booking_price_lines_reconcile AFTER INSERT OR DELETE OR UPDATE ON public.booking_price_lines DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.assert_booking_financial_totals();


--
-- Name: booking_rooms booking_rooms_dates_match_booking; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER booking_rooms_dates_match_booking BEFORE INSERT OR UPDATE ON public.booking_rooms FOR EACH ROW EXECUTE FUNCTION public.enforce_booking_allocation_dates();


--
-- Name: bookings bookings_require_guest_and_financials; Type: TRIGGER; Schema: public; Owner: -
--

CREATE CONSTRAINT TRIGGER bookings_require_guest_and_financials AFTER INSERT OR UPDATE ON public.bookings DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.assert_booking_commit_integrity();


--
-- Name: hotel_profile hotel_profile_no_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER hotel_profile_no_delete BEFORE DELETE ON public.hotel_profile FOR EACH ROW EXECUTE FUNCTION public.prevent_hotel_profile_delete();


--
-- Name: refunds refund_amount_within_payment; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER refund_amount_within_payment BEFORE INSERT OR UPDATE ON public.refunds FOR EACH ROW EXECUTE FUNCTION public.validate_refund_amount();


--
-- Name: refunds refund_updates_payment_status; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER refund_updates_payment_status AFTER INSERT OR DELETE OR UPDATE ON public.refunds FOR EACH ROW EXECUTE FUNCTION public.refresh_payment_refund_status();


--
-- Name: audit_logs audit_logs_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_logs
    ADD CONSTRAINT audit_logs_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: auth_sessions auth_sessions_rotated_to_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_sessions
    ADD CONSTRAINT auth_sessions_rotated_to_session_id_fkey FOREIGN KEY (rotated_to_session_id) REFERENCES public.auth_sessions(id) ON DELETE SET NULL;


--
-- Name: auth_sessions auth_sessions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_sessions
    ADD CONSTRAINT auth_sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: booking_cancellations booking_cancellations_booking_id_fkey1; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.booking_cancellations
    ADD CONSTRAINT booking_cancellations_booking_id_fkey1 FOREIGN KEY (booking_id) REFERENCES public.bookings(id) ON DELETE RESTRICT;


--
-- Name: booking_cancellations booking_cancellations_reviewed_by_fkey1; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.booking_cancellations
    ADD CONSTRAINT booking_cancellations_reviewed_by_fkey1 FOREIGN KEY (reviewed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: booking_financials booking_financials_booking_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.booking_financials
    ADD CONSTRAINT booking_financials_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES public.bookings(id) ON DELETE RESTRICT;


--
-- Name: booking_guests booking_guests_booking_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.booking_guests
    ADD CONSTRAINT booking_guests_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES public.bookings(id) ON DELETE CASCADE;


--
-- Name: booking_guests booking_guests_guest_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.booking_guests
    ADD CONSTRAINT booking_guests_guest_id_fkey FOREIGN KEY (guest_id) REFERENCES public.guests(id) ON DELETE RESTRICT;


--
-- Name: booking_price_lines booking_price_lines_booking_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.booking_price_lines
    ADD CONSTRAINT booking_price_lines_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES public.bookings(id) ON DELETE RESTRICT;


--
-- Name: booking_price_lines booking_price_lines_booking_room_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.booking_price_lines
    ADD CONSTRAINT booking_price_lines_booking_room_id_fkey FOREIGN KEY (booking_room_id) REFERENCES public.booking_rooms(id) ON DELETE RESTRICT;


--
-- Name: booking_price_lines booking_price_lines_source_room_rate_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.booking_price_lines
    ADD CONSTRAINT booking_price_lines_source_room_rate_id_fkey FOREIGN KEY (source_room_rate_id) REFERENCES public.room_rates(id) ON DELETE SET NULL;


--
-- Name: booking_rooms booking_rooms_booking_id_fkey1; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.booking_rooms
    ADD CONSTRAINT booking_rooms_booking_id_fkey1 FOREIGN KEY (booking_id) REFERENCES public.bookings(id) ON DELETE RESTRICT;


--
-- Name: booking_rooms booking_rooms_room_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.booking_rooms
    ADD CONSTRAINT booking_rooms_room_id_fkey FOREIGN KEY (room_id) REFERENCES public.rooms(id) ON DELETE RESTRICT;


--
-- Name: booking_status_history booking_status_history_booking_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.booking_status_history
    ADD CONSTRAINT booking_status_history_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES public.bookings(id) ON DELETE RESTRICT;


--
-- Name: booking_status_history booking_status_history_changed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.booking_status_history
    ADD CONSTRAINT booking_status_history_changed_by_fkey FOREIGN KEY (changed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: bookings bookings_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bookings
    ADD CONSTRAINT bookings_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: bookings bookings_room_type_id_fkey1; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bookings
    ADD CONSTRAINT bookings_room_type_id_fkey1 FOREIGN KEY (room_type_id) REFERENCES public.room_types(id) ON DELETE RESTRICT;


--
-- Name: guest_addresses guest_addresses_guest_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.guest_addresses
    ADD CONSTRAINT guest_addresses_guest_id_fkey FOREIGN KEY (guest_id) REFERENCES public.guests(id) ON DELETE CASCADE;


--
-- Name: hotel_media hotel_media_hotel_profile_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hotel_media
    ADD CONSTRAINT hotel_media_hotel_profile_id_fkey FOREIGN KEY (hotel_profile_id) REFERENCES public.hotel_profile(id) ON DELETE CASCADE;


--
-- Name: housekeeping_tasks housekeeping_tasks_assigned_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.housekeeping_tasks
    ADD CONSTRAINT housekeeping_tasks_assigned_staff_id_fkey FOREIGN KEY (assigned_staff_id) REFERENCES public.staff(id) ON DELETE SET NULL;


--
-- Name: housekeeping_tasks housekeeping_tasks_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.housekeeping_tasks
    ADD CONSTRAINT housekeeping_tasks_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: housekeeping_tasks housekeeping_tasks_room_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.housekeeping_tasks
    ADD CONSTRAINT housekeeping_tasks_room_id_fkey FOREIGN KEY (room_id) REFERENCES public.rooms(id) ON DELETE RESTRICT;


--
-- Name: maintenance_requests maintenance_requests_assigned_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.maintenance_requests
    ADD CONSTRAINT maintenance_requests_assigned_staff_id_fkey FOREIGN KEY (assigned_staff_id) REFERENCES public.staff(id) ON DELETE SET NULL;


--
-- Name: maintenance_requests maintenance_requests_reported_by_guest_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.maintenance_requests
    ADD CONSTRAINT maintenance_requests_reported_by_guest_id_fkey FOREIGN KEY (reported_by_guest_id) REFERENCES public.guests(id) ON DELETE SET NULL;


--
-- Name: maintenance_requests maintenance_requests_reported_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.maintenance_requests
    ADD CONSTRAINT maintenance_requests_reported_by_user_id_fkey FOREIGN KEY (reported_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: maintenance_requests maintenance_requests_room_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.maintenance_requests
    ADD CONSTRAINT maintenance_requests_room_id_fkey FOREIGN KEY (room_id) REFERENCES public.rooms(id) ON DELETE RESTRICT;


--
-- Name: password_reset_tokens password_reset_tokens_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.password_reset_tokens
    ADD CONSTRAINT password_reset_tokens_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: payment_gateway_configs payment_gateway_configs_configured_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_gateway_configs
    ADD CONSTRAINT payment_gateway_configs_configured_by_fkey FOREIGN KEY (configured_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: payment_gateway_configs payment_gateway_configs_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_gateway_configs
    ADD CONSTRAINT payment_gateway_configs_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: payment_transactions payment_transactions_gateway_config_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_transactions
    ADD CONSTRAINT payment_transactions_gateway_config_id_fkey FOREIGN KEY (gateway_config_id) REFERENCES public.payment_gateway_configs(id) ON DELETE RESTRICT;


--
-- Name: payment_transactions payment_transactions_payment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_transactions
    ADD CONSTRAINT payment_transactions_payment_id_fkey FOREIGN KEY (payment_id) REFERENCES public.payments(id) ON DELETE RESTRICT;


--
-- Name: payment_transactions payment_transactions_refund_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_transactions
    ADD CONSTRAINT payment_transactions_refund_id_fkey FOREIGN KEY (refund_id) REFERENCES public.refunds(id) ON DELETE RESTRICT;


--
-- Name: payment_webhook_events payment_webhook_events_gateway_config_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_webhook_events
    ADD CONSTRAINT payment_webhook_events_gateway_config_id_fkey FOREIGN KEY (gateway_config_id) REFERENCES public.payment_gateway_configs(id) ON DELETE RESTRICT;


--
-- Name: payment_webhook_events payment_webhook_events_linked_transaction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_webhook_events
    ADD CONSTRAINT payment_webhook_events_linked_transaction_id_fkey FOREIGN KEY (linked_transaction_id) REFERENCES public.payment_transactions(id) ON DELETE SET NULL;


--
-- Name: payments payments_booking_id_fkey1; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_booking_id_fkey1 FOREIGN KEY (booking_id) REFERENCES public.bookings(id) ON DELETE RESTRICT;


--
-- Name: payments payments_gateway_config_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_gateway_config_id_fkey FOREIGN KEY (gateway_config_id) REFERENCES public.payment_gateway_configs(id) ON DELETE RESTRICT;


--
-- Name: payments payments_recorded_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_recorded_by_fkey FOREIGN KEY (recorded_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: refunds refunds_initiated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.refunds
    ADD CONSTRAINT refunds_initiated_by_fkey FOREIGN KEY (initiated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: refunds refunds_payment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.refunds
    ADD CONSTRAINT refunds_payment_id_fkey FOREIGN KEY (payment_id) REFERENCES public.payments(id) ON DELETE RESTRICT;


--
-- Name: role_permissions role_permissions_new_permission_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.role_permissions
    ADD CONSTRAINT role_permissions_new_permission_id_fkey FOREIGN KEY (permission_id) REFERENCES public.permissions(id) ON DELETE RESTRICT;


--
-- Name: role_permissions role_permissions_new_role_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.role_permissions
    ADD CONSTRAINT role_permissions_new_role_id_fkey FOREIGN KEY (role_id) REFERENCES public.roles(id) ON DELETE CASCADE;


--
-- Name: room_amenities room_amenities_amenity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.room_amenities
    ADD CONSTRAINT room_amenities_amenity_id_fkey FOREIGN KEY (amenity_id) REFERENCES public.amenities(id) ON DELETE RESTRICT;


--
-- Name: room_amenities room_amenities_room_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.room_amenities
    ADD CONSTRAINT room_amenities_room_id_fkey FOREIGN KEY (room_id) REFERENCES public.rooms(id) ON DELETE CASCADE;


--
-- Name: room_rates room_rates_room_type_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.room_rates
    ADD CONSTRAINT room_rates_room_type_fk FOREIGN KEY (room_type_id) REFERENCES public.room_types(id) ON DELETE RESTRICT;


--
-- Name: room_status_history room_status_history_changed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.room_status_history
    ADD CONSTRAINT room_status_history_changed_by_fkey FOREIGN KEY (changed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: room_status_history room_status_history_room_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.room_status_history
    ADD CONSTRAINT room_status_history_room_id_fkey FOREIGN KEY (room_id) REFERENCES public.rooms(id) ON DELETE RESTRICT;


--
-- Name: room_type_amenities room_type_amenities_amenity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.room_type_amenities
    ADD CONSTRAINT room_type_amenities_amenity_id_fkey FOREIGN KEY (amenity_id) REFERENCES public.amenities(id) ON DELETE RESTRICT;


--
-- Name: room_type_amenities room_type_amenities_room_type_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.room_type_amenities
    ADD CONSTRAINT room_type_amenities_room_type_id_fkey FOREIGN KEY (room_type_id) REFERENCES public.room_types(id) ON DELETE CASCADE;


--
-- Name: room_type_beds room_type_beds_room_type_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.room_type_beds
    ADD CONSTRAINT room_type_beds_room_type_id_fkey FOREIGN KEY (room_type_id) REFERENCES public.room_types(id) ON DELETE CASCADE;


--
-- Name: room_rates room_type_rates_rate_plan_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.room_rates
    ADD CONSTRAINT room_type_rates_rate_plan_id_fkey FOREIGN KEY (rate_plan_id) REFERENCES public.rate_plans(id) ON DELETE RESTRICT;


--
-- Name: rooms rooms_room_type_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rooms
    ADD CONSTRAINT rooms_room_type_id_fkey FOREIGN KEY (room_type_id) REFERENCES public.room_types(id) ON DELETE RESTRICT;


--
-- Name: site_settings site_settings_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.site_settings
    ADD CONSTRAINT site_settings_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: staff staff_user_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff
    ADD CONSTRAINT staff_user_id_fk FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: super_administrator super_administrator_appointed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.super_administrator
    ADD CONSTRAINT super_administrator_appointed_by_fkey FOREIGN KEY (appointed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: super_administrator super_administrator_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.super_administrator
    ADD CONSTRAINT super_administrator_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.staff(id) ON DELETE RESTRICT;


--
-- Name: user_roles user_roles_granted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_roles
    ADD CONSTRAINT user_roles_granted_by_fkey FOREIGN KEY (granted_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: user_roles user_roles_role_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_roles
    ADD CONSTRAINT user_roles_role_id_fkey FOREIGN KEY (role_id) REFERENCES public.roles(id) ON DELETE RESTRICT;


--
-- Name: user_roles user_roles_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_roles
    ADD CONSTRAINT user_roles_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- PostgreSQL database dump complete
--


--
-- PostgreSQL database dump
--


-- Dumped from database version 19.0
-- Dumped by pg_dump version 19.0

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Data for Name: hotel_profile; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.hotel_profile (id, name, slug, description, address_line_1, address_line_2, city, region, postal_code, country_code, timezone, currency_code, email, phone, website_url, logo_url, created_at, updated_at) VALUES (1, 'Regal Empire Luxury Hotel', 'regal-empire-luxury-hotel', '', 'KM 132 Auchi-Okene Expressway', NULL, 'Auchi', 'Edo State', NULL, 'NG', 'Africa/Lagos', 'NGN', 'info@regalempire.org', '+2348163529281', 'https://regalempireluxuryhotel.com', 'https://regalempireluxuryhotel.com/wp-content/uploads/2026/05/regalempirelogo_nobg-255x255.webp', '2026-12-12 11:43:49.585868+01', '2026-12-12 11:43:49.585868+01');


--
-- Data for Name: permissions; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.permissions (id, permission_key, description) VALUES ('fbafaf1e-c3d0-4aec-b504-ac967a9a3dae', 'bookings.read', 'View hotel reservations');
INSERT INTO public.permissions (id, permission_key, description) VALUES ('b9e50581-7656-46b2-a222-05e8737bf79e', 'bookings.manage', 'Create and update reservations');
INSERT INTO public.permissions (id, permission_key, description) VALUES ('6d44114c-e075-4c0f-90e5-3e0c585eea33', 'bookings.check_in', 'Check guests in and out');
INSERT INTO public.permissions (id, permission_key, description) VALUES ('4ca90a70-e2d0-4647-86dc-d12fa091cd98', 'bookings.cancel', 'Manage reservation cancellations');
INSERT INTO public.permissions (id, permission_key, description) VALUES ('f7a66dda-1845-4a39-9aa3-a77630ce8fdc', 'payments.read', 'View payment records');
INSERT INTO public.permissions (id, permission_key, description) VALUES ('c28da9e5-7a63-43eb-97c4-eaaf070b8ffc', 'payments.manage', 'Manage payment and refund records');
INSERT INTO public.permissions (id, permission_key, description) VALUES ('d9903d87-f89e-4def-971f-17908c5951dc', 'rooms.manage', 'Manage room types and room inventory');
INSERT INTO public.permissions (id, permission_key, description) VALUES ('dde7f266-10dc-4aa9-85c8-17050476dd3b', 'staff.manage', 'Manage staff accounts and role assignments');
INSERT INTO public.permissions (id, permission_key, description) VALUES ('d5345231-810e-4ba3-a0f3-07f9e7551287', 'settings.manage', 'Manage hotel site settings');
INSERT INTO public.permissions (id, permission_key, description) VALUES ('b65f655f-c9b5-46bf-b684-ffa2bcb4ed27', 'guests.read', 'View guest records');
INSERT INTO public.permissions (id, permission_key, description) VALUES ('b7791a1d-3b02-4f3f-b5df-8d43a113af01', 'guests.manage', 'Create and update guest records');
INSERT INTO public.permissions (id, permission_key, description) VALUES ('efd3e49a-cf1c-4a21-8fee-462b57d69fe0', 'rooms.read', 'View room types and inventory');
INSERT INTO public.permissions (id, permission_key, description) VALUES ('39a9043a-f8c7-443c-8778-d0da1708b70b', 'housekeeping.read', 'View housekeeping tasks');
INSERT INTO public.permissions (id, permission_key, description) VALUES ('236653e8-1d98-4ced-8bb4-83102cd27206', 'housekeeping.manage', 'Assign and complete housekeeping tasks');
INSERT INTO public.permissions (id, permission_key, description) VALUES ('9f32ad3c-a1d0-4e56-8d53-36b6b39efc46', 'maintenance.read', 'View maintenance requests');
INSERT INTO public.permissions (id, permission_key, description) VALUES ('0891c7b6-798f-4b2f-9a82-35fc7f00e625', 'maintenance.manage', 'Manage maintenance requests');
INSERT INTO public.permissions (id, permission_key, description) VALUES ('f24ab491-edf1-4881-a97d-f3bd321149f2', 'gateways.manage', 'Enable payment gateways and rotate credentials');


--
-- Data for Name: rate_plans; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.rate_plans (id, code, name, cancellation_terms, is_refundable, is_active, created_at, updated_at) VALUES ('c2523f2a-4ec4-4229-b791-b17c05f605d7', 'standard', 'Standard', 'Cancellation terms are subject to the hotel policy.', false, true, '2026-12-12 11:43:49.585868+01', '2026-12-12 11:43:49.585868+01');


--
-- Data for Name: roles; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.roles (id, name, code, description, created_at) VALUES ('65c23ce4-f9b3-43a7-83eb-fbf1f7471033', 'Front Desk', 'front-desk', 'Guest service and reservation operations', '2026-12-12 11:42:39.039585+01');
INSERT INTO public.roles (id, name, code, description, created_at) VALUES ('6e2b20e3-4e3d-4de6-9fcc-63df36da66c9', 'Finance', 'finance', 'Payment and refund operations', '2026-12-12 11:42:39.039585+01');
INSERT INTO public.roles (id, name, code, description, created_at) VALUES ('4cb60640-9581-41e6-8128-2238ddc3795e', 'General Manager', 'general_manager', 'Full access to hotel operations', '2026-12-12 11:42:39.039585+01');
INSERT INTO public.roles (id, name, code, description, created_at) VALUES ('74934fd2-cadf-4049-943d-9627f13548a4', 'Receptionist', 'receptionist', 'Front desk and guest reservation operations', '2026-12-12 11:43:49.585868+01');
INSERT INTO public.roles (id, name, code, description, created_at) VALUES ('61c3c32a-25f1-4959-9c46-7a8681134de2', 'Accountant', 'accountant', 'Payment and financial operations', '2026-12-12 11:43:49.585868+01');
INSERT INTO public.roles (id, name, code, description, created_at) VALUES ('c4d60e13-650b-4b47-82b3-325c4f149ea3', 'Housekeeping', 'housekeeping', 'Housekeeping task operations', '2026-12-12 11:43:49.585868+01');
INSERT INTO public.roles (id, name, code, description, created_at) VALUES ('acb81793-accf-4aa0-86a2-5efb75cf07d8', 'Maintenance', 'maintenance', 'Maintenance request operations', '2026-12-12 11:43:49.585868+01');


--
-- Data for Name: role_permissions; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.role_permissions (role_id, permission_id) VALUES ('4cb60640-9581-41e6-8128-2238ddc3795e', 'fbafaf1e-c3d0-4aec-b504-ac967a9a3dae');
INSERT INTO public.role_permissions (role_id, permission_id) VALUES ('74934fd2-cadf-4049-943d-9627f13548a4', 'fbafaf1e-c3d0-4aec-b504-ac967a9a3dae');
INSERT INTO public.role_permissions (role_id, permission_id) VALUES ('61c3c32a-25f1-4959-9c46-7a8681134de2', 'fbafaf1e-c3d0-4aec-b504-ac967a9a3dae');
INSERT INTO public.role_permissions (role_id, permission_id) VALUES ('4cb60640-9581-41e6-8128-2238ddc3795e', 'b9e50581-7656-46b2-a222-05e8737bf79e');
INSERT INTO public.role_permissions (role_id, permission_id) VALUES ('74934fd2-cadf-4049-943d-9627f13548a4', 'b9e50581-7656-46b2-a222-05e8737bf79e');
INSERT INTO public.role_permissions (role_id, permission_id) VALUES ('4cb60640-9581-41e6-8128-2238ddc3795e', '6d44114c-e075-4c0f-90e5-3e0c585eea33');
INSERT INTO public.role_permissions (role_id, permission_id) VALUES ('74934fd2-cadf-4049-943d-9627f13548a4', '6d44114c-e075-4c0f-90e5-3e0c585eea33');
INSERT INTO public.role_permissions (role_id, permission_id) VALUES ('4cb60640-9581-41e6-8128-2238ddc3795e', '4ca90a70-e2d0-4647-86dc-d12fa091cd98');
INSERT INTO public.role_permissions (role_id, permission_id) VALUES ('74934fd2-cadf-4049-943d-9627f13548a4', '4ca90a70-e2d0-4647-86dc-d12fa091cd98');
INSERT INTO public.role_permissions (role_id, permission_id) VALUES ('4cb60640-9581-41e6-8128-2238ddc3795e', 'f7a66dda-1845-4a39-9aa3-a77630ce8fdc');
INSERT INTO public.role_permissions (role_id, permission_id) VALUES ('61c3c32a-25f1-4959-9c46-7a8681134de2', 'f7a66dda-1845-4a39-9aa3-a77630ce8fdc');
INSERT INTO public.role_permissions (role_id, permission_id) VALUES ('4cb60640-9581-41e6-8128-2238ddc3795e', 'c28da9e5-7a63-43eb-97c4-eaaf070b8ffc');
INSERT INTO public.role_permissions (role_id, permission_id) VALUES ('61c3c32a-25f1-4959-9c46-7a8681134de2', 'c28da9e5-7a63-43eb-97c4-eaaf070b8ffc');
INSERT INTO public.role_permissions (role_id, permission_id) VALUES ('4cb60640-9581-41e6-8128-2238ddc3795e', 'd9903d87-f89e-4def-971f-17908c5951dc');
INSERT INTO public.role_permissions (role_id, permission_id) VALUES ('4cb60640-9581-41e6-8128-2238ddc3795e', 'dde7f266-10dc-4aa9-85c8-17050476dd3b');
INSERT INTO public.role_permissions (role_id, permission_id) VALUES ('4cb60640-9581-41e6-8128-2238ddc3795e', 'd5345231-810e-4ba3-a0f3-07f9e7551287');
INSERT INTO public.role_permissions (role_id, permission_id) VALUES ('4cb60640-9581-41e6-8128-2238ddc3795e', 'b65f655f-c9b5-46bf-b684-ffa2bcb4ed27');
INSERT INTO public.role_permissions (role_id, permission_id) VALUES ('74934fd2-cadf-4049-943d-9627f13548a4', 'b65f655f-c9b5-46bf-b684-ffa2bcb4ed27');
INSERT INTO public.role_permissions (role_id, permission_id) VALUES ('4cb60640-9581-41e6-8128-2238ddc3795e', 'b7791a1d-3b02-4f3f-b5df-8d43a113af01');
INSERT INTO public.role_permissions (role_id, permission_id) VALUES ('74934fd2-cadf-4049-943d-9627f13548a4', 'b7791a1d-3b02-4f3f-b5df-8d43a113af01');
INSERT INTO public.role_permissions (role_id, permission_id) VALUES ('4cb60640-9581-41e6-8128-2238ddc3795e', 'efd3e49a-cf1c-4a21-8fee-462b57d69fe0');
INSERT INTO public.role_permissions (role_id, permission_id) VALUES ('74934fd2-cadf-4049-943d-9627f13548a4', 'efd3e49a-cf1c-4a21-8fee-462b57d69fe0');
INSERT INTO public.role_permissions (role_id, permission_id) VALUES ('c4d60e13-650b-4b47-82b3-325c4f149ea3', 'efd3e49a-cf1c-4a21-8fee-462b57d69fe0');
INSERT INTO public.role_permissions (role_id, permission_id) VALUES ('acb81793-accf-4aa0-86a2-5efb75cf07d8', 'efd3e49a-cf1c-4a21-8fee-462b57d69fe0');
INSERT INTO public.role_permissions (role_id, permission_id) VALUES ('4cb60640-9581-41e6-8128-2238ddc3795e', '39a9043a-f8c7-443c-8778-d0da1708b70b');
INSERT INTO public.role_permissions (role_id, permission_id) VALUES ('c4d60e13-650b-4b47-82b3-325c4f149ea3', '39a9043a-f8c7-443c-8778-d0da1708b70b');
INSERT INTO public.role_permissions (role_id, permission_id) VALUES ('4cb60640-9581-41e6-8128-2238ddc3795e', '236653e8-1d98-4ced-8bb4-83102cd27206');
INSERT INTO public.role_permissions (role_id, permission_id) VALUES ('c4d60e13-650b-4b47-82b3-325c4f149ea3', '236653e8-1d98-4ced-8bb4-83102cd27206');
INSERT INTO public.role_permissions (role_id, permission_id) VALUES ('4cb60640-9581-41e6-8128-2238ddc3795e', '9f32ad3c-a1d0-4e56-8d53-36b6b39efc46');
INSERT INTO public.role_permissions (role_id, permission_id) VALUES ('acb81793-accf-4aa0-86a2-5efb75cf07d8', '9f32ad3c-a1d0-4e56-8d53-36b6b39efc46');
INSERT INTO public.role_permissions (role_id, permission_id) VALUES ('4cb60640-9581-41e6-8128-2238ddc3795e', '0891c7b6-798f-4b2f-9a82-35fc7f00e625');
INSERT INTO public.role_permissions (role_id, permission_id) VALUES ('acb81793-accf-4aa0-86a2-5efb75cf07d8', '0891c7b6-798f-4b2f-9a82-35fc7f00e625');


--
-- Data for Name: room_types; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.room_types (id, name, slug, description, max_adults, max_children, size_sqft, default_nightly_rate, image_url, is_active, created_at, updated_at, max_occupancy, currency_code, gallery_images, is_bookable) VALUES ('10000000-0000-4000-8000-000000000001', 'Classic Room', 'classic-room', 'Comfortable, practical, and budget-friendly, with all the essentials for a relaxing stay.', 2, 0, 456, 40000.00, 'https://regalempireluxuryhotel.com/wp-content/uploads/2026/05/IMG_1535-768x576.webp', true, '2026-12-12 11:42:39.039585+01', '2026-12-12 11:42:39.039585+01', 2, 'NGN', '[]', true);
INSERT INTO public.room_types (id, name, slug, description, max_adults, max_children, size_sqft, default_nightly_rate, image_url, is_active, created_at, updated_at, max_occupancy, currency_code, gallery_images, is_bookable) VALUES ('10000000-0000-4000-8000-000000000002', 'Standard Room', 'standard-room', 'Thoughtful modern comforts, cozy bedding, and a little more room to settle in.', 2, 0, 456, 60000.00, 'https://regalempireluxuryhotel.com/wp-content/uploads/2023/05/IMG_1509-1-scaled.webp', true, '2026-12-12 11:42:39.039585+01', '2026-12-12 11:42:39.039585+01', 2, 'NGN', '[]', true);
INSERT INTO public.room_types (id, name, slug, description, max_adults, max_children, size_sqft, default_nightly_rate, image_url, is_active, created_at, updated_at, max_occupancy, currency_code, gallery_images, is_bookable) VALUES ('10000000-0000-4000-8000-000000000003', 'Deluxe Executive', 'deluxe-executive', 'Generous space, refined finishes, and a comfortable place to work or unwind.', 3, 0, 560, 120000.00, 'https://regalempireluxuryhotel.com/wp-content/uploads/2023/05/IMG_3262-1-scaled.webp', true, '2026-12-12 11:42:39.039585+01', '2026-12-12 11:42:39.039585+01', 3, 'NGN', '[]', true);
INSERT INTO public.room_types (id, name, slug, description, max_adults, max_children, size_sqft, default_nightly_rate, image_url, is_active, created_at, updated_at, max_occupancy, currency_code, gallery_images, is_bookable) VALUES ('10000000-0000-4000-8000-000000000004', 'Diplomatic Suite', 'diplomatic-suite', 'A spacious apartment-style retreat with separate sitting and entertainment areas.', 3, 0, 1162, 150000.00, 'https://regalempireluxuryhotel.com/wp-content/uploads/2023/05/IMG_1535-scaled.webp', true, '2026-12-12 11:42:39.039585+01', '2026-12-12 11:42:39.039585+01', 3, 'NGN', '[]', true);


--
-- PostgreSQL database dump complete
--
