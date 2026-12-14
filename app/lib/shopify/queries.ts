// Every GraphQL document StorePilot sends to the Admin API lives here, so the
// scope list in shopify.app.toml can be audited against one file.
//
// read_shopify_payments_disputes            -> DISPUTES_QUERY, DISPUTE_QUERY
// read_orders (+ read_customers)            -> ORDER_EVIDENCE_QUERY, ORDER_HISTORY_QUERY,
//                                              ORDER_RISK_QUERY, ORDER_JOURNEY_QUERY,
//                                              ORDER_TIMELINE_QUERY, FULFILLMENT_EVENTS_QUERY
// read_returns (not requested yet)          -> ORDER_RETURNS_QUERY (optional, see below)
// read_legal_policies                       -> SHOP_QUERY
// write_shopify_payments_dispute_evidences  -> DISPUTE_EVIDENCE_UPDATE

const DISPUTE_FIELDS = `#graphql
  fragment DisputeFields on ShopifyPaymentsDispute {
    id
    type
    status
    initiatedAt
    evidenceDueBy
    evidenceSentOn
    finalizedOn
    amount { amount currencyCode }
    reasonDetails { reason networkReasonCode }
    order { id name }
    disputeEvidence { id submitted }
  }
`;

export const DISPUTES_QUERY = `#graphql
  ${DISPUTE_FIELDS}
  query StorePilotDisputes($first: Int!, $after: String, $query: String) {
    disputes(first: $first, after: $after, query: $query, reverse: true) {
      edges { node { ...DisputeFields } }
      pageInfo { hasNextPage endCursor }
    }
  }
`;

export const DISPUTE_QUERY = `#graphql
  ${DISPUTE_FIELDS}
  query StorePilotDispute($id: ID!) {
    dispute(id: $id) { ...DisputeFields }
  }
`;

export const ORDER_EVIDENCE_QUERY = `#graphql
  query StorePilotOrderEvidence($id: ID!) {
    order(id: $id) {
      id
      name
      createdAt
      sourceName
      tags
      clientIp
      email
      note
      customAttributes { key value }
      discountCodes
      edited
      cancelledAt
      cancelReason
      displayFinancialStatus
      totalPriceSet { shopMoney { amount currencyCode } }
      customer {
        id
        firstName
        lastName
        email
        createdAt
        numberOfOrders
        amountSpent { amount currencyCode }
      }
      billingAddress { name address1 address2 city province provinceCode zip country countryCodeV2 }
      shippingAddress { name address1 address2 city province provinceCode zip country countryCodeV2 }
      lineItems(first: 50) {
        nodes {
          title
          variantTitle
          sku
          quantity
          requiresShipping
          isGiftCard
          originalUnitPriceSet { shopMoney { amount } }
        }
      }
      transactions(first: 20) {
        kind
        status
        gateway
        paymentDetails {
          ... on CardPaymentDetails {
            company
            number
            avsResultCode
            cvvResultCode
          }
        }
      }
      fulfillments(first: 20) {
        id
        status
        displayStatus
        createdAt
        deliveredAt
        trackingInfo(first: 5) { company number url }
      }
      refunds(first: 20) {
        createdAt
        note
        totalRefundedSet { shopMoney { amount } }
      }
    }
  }
`;

// --- Optional evidence -------------------------------------------------------
// Each query below adds detail to the pack but is not required to build it.
// They run separately and in parallel (lib/shopify/api.server fetchOrderExtras)
// so a missing scope or a field Shopify renames only drops that one part of
// the pack; the merchant sees which part in the pack ("Not available").

/**
 * The customer's earlier orders, to count paid, fulfilled, undisputed ones and
 * to compare their IP and shipping address with the disputed order's (Visa CE 3.0).
 */
export const ORDER_HISTORY_QUERY = `#graphql
  query StorePilotOrderHistory($id: ID!) {
    order(id: $id) {
      id
      customer {
        id
        orders(first: 100, sortKey: CREATED_AT, reverse: true) {
          nodes {
            id
            name
            createdAt
            clientIp
            shippingAddress { address1 zip countryCodeV2 }
            cancelledAt
            displayFinancialStatus
            displayFulfillmentStatus
            disputes { id status }
          }
        }
      }
    }
  }
`;

/** Shopify's fraud analysis (and any fraud app's) for the order. */
export const ORDER_RISK_QUERY = `#graphql
  query StorePilotOrderRisk($id: ID!) {
    order(id: $id) {
      id
      risk {
        recommendation
        assessments {
          riskLevel
          facts { description sentiment }
        }
      }
    }
  }
`;

/** How the customer found the store and how long they browsed before buying. */
export const ORDER_JOURNEY_QUERY = `#graphql
  query StorePilotOrderJourney($id: ID!) {
    order(id: $id) {
      id
      customerJourneySummary {
        customerOrderIndex
        daysToConversion
        firstVisit { occurredAt source landingPage referrerUrl }
        lastVisit { occurredAt source landingPage referrerUrl }
      }
    }
  }
`;

/** The order timeline: staff comments and system events (emails sent, edits…). */
export const ORDER_TIMELINE_QUERY = `#graphql
  query StorePilotOrderTimeline($id: ID!) {
    order(id: $id) {
      id
      events(first: 100, sortKey: CREATED_AT) {
        nodes {
          __typename
          createdAt
          message
          attributeToUser
          ... on CommentEvent { rawMessage }
        }
      }
    }
  }
`;

/** Carrier scans per fulfillment, for "delivered on X in Y" and estimated delivery. */
export const FULFILLMENT_EVENTS_QUERY = `#graphql
  query StorePilotFulfillmentEvents($id: ID!) {
    order(id: $id) {
      id
      fulfillments(first: 20) {
        id
        estimatedDeliveryAt
        inTransitAt
        events(first: 50, sortKey: HAPPENED_AT) {
          nodes { status happenedAt message city province country }
        }
      }
    }
  }
`;

/**
 * Returns opened on the order. Needs the read_returns scope, which
 * shopify.app.toml doesn't request yet; until it does this query fails and
 * the pack shows returns as not available.
 */
export const ORDER_RETURNS_QUERY = `#graphql
  query StorePilotOrderReturns($id: ID!) {
    order(id: $id) {
      id
      returns(first: 10) {
        nodes { id name status totalQuantity createdAt closedAt }
      }
    }
  }
`;

export const SHOP_QUERY = `#graphql
  query StorePilotShop {
    shop {
      name
      email
      currencyCode
      ianaTimezone
      shopPolicies { type body }
    }
  }
`;

// No scope needed: an app can always read its own subscriptions.
export const ACTIVE_SUBSCRIPTIONS_QUERY = `#graphql
  query StorePilotActiveSubscriptions {
    currentAppInstallation {
      activeSubscriptions { id name status }
    }
  }
`;

export const DISPUTE_EVIDENCE_UPDATE = `#graphql
  mutation StorePilotEvidenceUpdate($id: ID!, $input: ShopifyPaymentsDisputeEvidenceUpdateInput!) {
    disputeEvidenceUpdate(id: $id, input: $input) {
      disputeEvidence { id submitted }
      userErrors { field message }
    }
  }
`;

// ---- Attaching the evidence packet PDF (ATTACH_PACKET=on) -------------------
// See docs/EVIDENCE_FILES.md. The three documents below are valid on the app's
// version, but `uploadedFiles` / `deletedFileIds` inside the update's
// $input only exist from 2027-01, so attach.server.ts sends all three on
// ATTACH_API_VERSION. Adding or deleting files also needs the
// write_shopify_payments_dispute_file_uploads scope, which the app does NOT
// request yet: until it does, Shopify answers ACCESS_DENIED.
//
// read_shopify_payments_dispute_evidences  -> DISPUTE_EVIDENCE_FILES_QUERY
// (staged uploads need no extra scope)     -> STAGED_UPLOADS_CREATE
// write_shopify_payments_dispute_evidences
//   + write_shopify_payments_dispute_file_uploads -> DISPUTE_EVIDENCE_ATTACH_FILE

export const ATTACH_API_VERSION = "2027-01";

export const DISPUTE_EVIDENCE_FILES_QUERY = `#graphql
  query StorePilotEvidenceFiles($id: ID!) {
    disputeEvidence(id: $id) {
      id
      submitted
      disputeFileUploads { id originalFileName fileSize fileType disputeEvidenceType }
    }
  }
`;

export const STAGED_UPLOADS_CREATE = `#graphql
  mutation StorePilotStagedUploadsCreate($input: [StagedUploadInput!]!) {
    stagedUploadsCreate(input: $input) {
      stagedTargets { url resourceUrl parameters { name value } }
      userErrors { field message }
    }
  }
`;

export const DISPUTE_EVIDENCE_ATTACH_FILE = `#graphql
  mutation StorePilotEvidenceAttachFile($id: ID!, $input: ShopifyPaymentsDisputeEvidenceUpdateInput!) {
    disputeEvidenceUpdate(id: $id, input: $input) {
      disputeEvidence {
        id
        submitted
        disputeFileUploads { id originalFileName fileSize disputeEvidenceType }
      }
      userErrors { field message code }
    }
  }
`;

/** Every subscription this install has had (billing.server firstPaidAt: one trial per store). */
export const ALL_SUBSCRIPTIONS_QUERY = `#graphql
  query StorePilotAllSubscriptions {
    currentAppInstallation {
      allSubscriptions(first: 50, sortKey: CREATED_AT) {
        nodes { name status createdAt }
      }
    }
  }
`;
