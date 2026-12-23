"use strict";
(() => {
  // src/shared/constants.ts
  var DEFAULT_PERSONAL_INFO = {
    firstName: "",
    middleName: "",
    lastName: "",
    email: "",
    phone: "",
    address: "",
    city: "",
    state: "",
    country: "",
    postalCode: ""
  };
  var DEFAULT_PROFESSIONAL_LINKS = {
    linkedinUrl: "",
    githubUrl: "",
    portfolioUrl: ""
  };
  var DEFAULT_USER_PROFILE = {
    personal: { ...DEFAULT_PERSONAL_INFO },
    education: [],
    employment: [],
    links: { ...DEFAULT_PROFESSIONAL_LINKS },
    workAuthorized: "",
    sponsorshipRequired: ""
  };
  var INITIAL_DETECTION_STATE = {
    platformId: "unknown",
    platformName: "Unknown",
    isSupported: false,
    isApplicationPage: false,
    pageType: "unsupported",
    reason: "Unsupported website or no active recruitment page detected.",
    url: ""
  };

  // src/adapters/greenhouseAdapter.ts
  var GREENHOUSE_BOARD_HOST_PATTERN = /^(?:[a-z0-9-]+\.)*(?:boards|job-boards|my)(?:\.[a-z0-9-]+)*\.greenhouse\.io$/i;
  var GREENHOUSE_PORTAL_HOST_PATTERN = /^(?:[a-z0-9-]+\.)*my(?:\.[a-z0-9-]+)*\.greenhouse\.io$/i;
  var GREENHOUSE_ACTION_HOST_PATTERN = /^(?:[a-z0-9-]+\.)*greenhouse\.io$/i;
  var GREENHOUSE_APPLY_PATH_PATTERN = /(?:^|\/)(?:apply|application)(?:\/|$)/i;
  var GREENHOUSE_APPLY_HASH_PATTERN = /^#(?:app|application|application_form|application-form)$/i;
  var GREENHOUSE_JOB_PATH_PATTERN = /^\/(?:[^/]+\/jobs\/[^/]+|jobs\/[^/]+|view_job|embed\/job_app)/i;
  var GREENHOUSE_APPLICATION_SELECTORS = [
    "form#application_form",
    "form#application-form",
    'input[name="job_application[first_name]"]',
    'input[name^="job_application["]',
    "#application-form input#first_name",
    "#application-form input#email",
    "#application_form input#first_name",
    "form.application--form input#email"
  ];
  function parseHttpUrl(rawUrl) {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }
  function hasEmbeddedGreenhouseForm(doc) {
    if (typeof doc.querySelectorAll === "function") {
      const forms = doc.querySelectorAll("form[action]");
      for (const form of Array.from(forms)) {
        const action = form.getAttribute("action");
        if (action) {
          const parsedAction = parseHttpUrl(action);
          if (parsedAction && GREENHOUSE_ACTION_HOST_PATTERN.test(parsedAction.hostname)) {
            return true;
          }
        }
      }
      const iframes = doc.querySelectorAll("iframe[src]");
      for (const iframe of Array.from(iframes)) {
        const src = iframe.getAttribute("src");
        if (src) {
          const parsedSrc = parseHttpUrl(src);
          if (parsedSrc && GREENHOUSE_BOARD_HOST_PATTERN.test(parsedSrc.hostname)) {
            return true;
          }
        }
      }
    } else {
      const form = doc.querySelector("form#application_form, form[action]");
      const action = form?.getAttribute("action");
      if (action) {
        const parsedAction = parseHttpUrl(action);
        if (parsedAction && GREENHOUSE_ACTION_HOST_PATTERN.test(parsedAction.hostname)) {
          return true;
        }
      }
      const iframe = doc.querySelector("iframe[src]");
      const src = iframe?.getAttribute("src");
      if (src) {
        const parsedSrc = parseHttpUrl(src);
        if (parsedSrc && GREENHOUSE_BOARD_HOST_PATTERN.test(parsedSrc.hostname)) {
          return true;
        }
      }
    }
    return false;
  }
  var GreenhouseAdapter = class {
    id = "greenhouse";
    displayName = "Greenhouse";
    isSupportedUrl(url) {
      const parsed = parseHttpUrl(url);
      if (!parsed) {
        return false;
      }
      return GREENHOUSE_BOARD_HOST_PATTERN.test(parsed.hostname);
    }
    getPageSignals(doc, url) {
      const signals = [];
      const parsed = parseHttpUrl(url);
      if (parsed && GREENHOUSE_BOARD_HOST_PATTERN.test(parsed.hostname)) {
        signals.push(`hostname:${parsed.hostname}`);
        if (GREENHOUSE_APPLY_PATH_PATTERN.test(parsed.pathname) || GREENHOUSE_APPLY_HASH_PATTERN.test(parsed.hash)) {
          signals.push("path:application-route");
        } else if (GREENHOUSE_JOB_PATH_PATTERN.test(parsed.pathname)) {
          signals.push("path:job-posting");
        } else if (GREENHOUSE_PORTAL_HOST_PATTERN.test(parsed.hostname)) {
          signals.push("path:candidate-portal");
        } else {
          signals.push("path:job-board");
        }
      }
      if (doc) {
        for (const selector of GREENHOUSE_APPLICATION_SELECTORS) {
          if (doc.querySelector(selector)) {
            signals.push(`dom:${selector}`);
            break;
          }
        }
        if (hasEmbeddedGreenhouseForm(doc)) {
          signals.push("dom:embedded-greenhouse-form");
        }
      }
      return signals;
    }
    detectFromUrl(url) {
      return this.evaluate(null, url);
    }
    detectFromDocument(doc, url) {
      return this.evaluate(doc, url);
    }
    evaluate(doc, url) {
      const parsed = parseHttpUrl(url);
      if (!parsed) {
        return this.unsupportedResult(url, "URL is missing or malformed.");
      }
      const isSupportedHost = GREENHOUSE_BOARD_HOST_PATTERN.test(parsed.hostname);
      const isPortalHost = GREENHOUSE_PORTAL_HOST_PATTERN.test(parsed.hostname);
      const signals = this.getPageSignals(doc, url);
      const hasDomApplicationForm = Boolean(
        doc && (GREENHOUSE_APPLICATION_SELECTORS.some((selector) => doc.querySelector(selector)) || hasEmbeddedGreenhouseForm(doc))
      );
      if (!isSupportedHost) {
        if (hasDomApplicationForm) {
          return {
            platformId: this.id,
            platformName: this.displayName,
            isSupported: true,
            isApplicationPage: true,
            pageType: "application",
            reason: "Embedded Greenhouse application form detected on this page.",
            url,
            signals
          };
        }
        return this.unsupportedResult(url, "URL does not match a supported Greenhouse domain.");
      }
      const hasUrlApplySignal = GREENHOUSE_APPLY_PATH_PATTERN.test(parsed.pathname) || GREENHOUSE_APPLY_HASH_PATTERN.test(parsed.hash);
      if (hasUrlApplySignal || hasDomApplicationForm) {
        return {
          platformId: this.id,
          platformName: this.displayName,
          isSupported: true,
          isApplicationPage: true,
          pageType: "application",
          reason: hasDomApplicationForm ? "Greenhouse domain and application form elements detected." : "Greenhouse application route (/apply) detected.",
          url,
          signals
        };
      }
      const isJobPosting = GREENHOUSE_JOB_PATH_PATTERN.test(parsed.pathname);
      if (isPortalHost && !isJobPosting) {
        return {
          platformId: this.id,
          platformName: this.displayName,
          isSupported: true,
          isApplicationPage: false,
          pageType: "portal",
          reason: "Greenhouse candidate portal detected, but no active job posting or application form was found.",
          url,
          signals
        };
      }
      return {
        platformId: this.id,
        platformName: this.displayName,
        isSupported: true,
        isApplicationPage: false,
        pageType: "job_board",
        reason: isJobPosting ? "Greenhouse job posting detected, but no active application form was found." : "Greenhouse job board detected. Open a job posting or application form.",
        url,
        signals
      };
    }
    unsupportedResult(url, reason) {
      return {
        platformId: "unknown",
        platformName: "Unknown",
        isSupported: false,
        isApplicationPage: false,
        pageType: "unsupported",
        reason,
        url,
        signals: []
      };
    }
  };

  // src/adapters/autofillUtils.ts
  var DISALLOWED_INPUT_TYPES = /* @__PURE__ */ new Set([
    "hidden",
    "checkbox",
    "radio",
    "file",
    "submit",
    "button",
    "reset",
    "image",
    "password"
  ]);
  var DEFAULT_ALLOWED_INPUT_TYPES = /* @__PURE__ */ new Set(["", "text"]);
  function escapeSelectorAttr(value) {
    return value.replace(/["\\]/g, "\\$&");
  }
  function normalizeLabelText(raw) {
    return raw.replace(/\*/g, " ").replace(/\(required\)|\brequired\b/gi, " ").replace(/\s+/g, " ").trim().toLowerCase();
  }
  function queryElements(root, selector) {
    if (typeof root.querySelectorAll === "function") {
      return Array.from(root.querySelectorAll(selector));
    }
    const single = root.querySelector(selector);
    return single ? [single] : [];
  }
  function getAccessibleLabel(doc, input) {
    const ariaLabel = input.getAttribute?.("aria-label");
    if (ariaLabel && ariaLabel.trim()) {
      return ariaLabel.trim();
    }
    const labelledBy2 = input.getAttribute?.("aria-labelledby");
    if (labelledBy2 && labelledBy2.trim()) {
      const parts = labelledBy2.trim().split(/\s+/).map((id) => doc.querySelector(`#${escapeSelectorAttr(id)}`)?.textContent?.trim() ?? "").filter((text) => text.length > 0);
      if (parts.length > 0) {
        return parts.join(" ");
      }
    }
    if (input.id) {
      const explicitLabel = doc.querySelector(`label[for="${escapeSelectorAttr(input.id)}"]`);
      if (explicitLabel?.textContent?.trim()) {
        return explicitLabel.textContent.trim();
      }
    }
    const wrappingLabel = typeof input.closest === "function" ? input.closest("label") : null;
    if (wrappingLabel?.textContent?.trim()) {
      return wrappingLabel.textContent.trim();
    }
    const fieldWrapper = typeof input.closest === "function" ? input.closest('[data-automation-id^="formField-"]') : null;
    if (fieldWrapper && typeof fieldWrapper.querySelectorAll === "function") {
      const nestedInputs = fieldWrapper.querySelectorAll("input");
      if (nestedInputs.length === 1) {
        const formLabel = fieldWrapper.querySelector('[data-automation-id="formLabel"]') ?? fieldWrapper.querySelector("label");
        if (formLabel?.textContent?.trim()) {
          return formLabel.textContent.trim();
        }
      }
    }
    return "";
  }
  function isEligibleInputCandidate(doc, candidate, config) {
    const input = candidate;
    if (input.tagName && input.tagName.toUpperCase() !== "INPUT") {
      return false;
    }
    const rawType = (input.getAttribute?.("type") ?? input.type ?? "text").toLowerCase();
    if (DISALLOWED_INPUT_TYPES.has(rawType)) {
      return false;
    }
    const allowedTypes = config.allowedInputTypes ?? DEFAULT_ALLOWED_INPUT_TYPES;
    if (!allowedTypes.has(rawType)) {
      return false;
    }
    if (input.disabled || input.readOnly || input.hidden || input.getAttribute?.("aria-hidden") === "true") {
      return false;
    }
    const autocomplete = (input.getAttribute?.("autocomplete") ?? "").trim().toLowerCase();
    if (autocomplete && config.disallowedAutocomplete.has(autocomplete)) {
      return false;
    }
    const labelText = getAccessibleLabel(doc, input);
    const metadataToInspect = [
      input.id ?? "",
      input.name ?? "",
      input.getAttribute?.("data-automation-id") ?? "",
      input.getAttribute?.("aria-label") ?? "",
      labelText
    ].join(" ");
    if (config.negativePattern.test(metadataToInspect)) {
      return false;
    }
    return true;
  }
  function collectTierMatches(doc, selectors, config) {
    const unique = /* @__PURE__ */ new Set();
    let matchedSelector = "";
    for (const selector of selectors) {
      for (const el of queryElements(doc, selector)) {
        if (isEligibleInputCandidate(doc, el, config)) {
          if (!matchedSelector) {
            matchedSelector = selector;
          }
          unique.add(el);
        }
      }
    }
    return { elements: Array.from(unique), matchedSelector };
  }
  function findUniqueInputField(doc, config) {
    const tier1 = collectTierMatches(doc, config.tier1Selectors, config);
    if (tier1.elements.length === 1 && tier1.elements[0]) {
      return { status: "found", element: tier1.elements[0], matchedBy: tier1.matchedSelector };
    }
    if (tier1.elements.length > 1) {
      return {
        status: "ambiguous",
        reason: `Multiple ${config.fieldLabel} fields detected; unable to determine a unique target.`
      };
    }
    const tier2 = collectTierMatches(doc, config.tier2Selectors, config);
    if (tier2.elements.length === 1 && tier2.elements[0]) {
      return { status: "found", element: tier2.elements[0], matchedBy: tier2.matchedSelector };
    }
    if (tier2.elements.length > 1) {
      return {
        status: "ambiguous",
        reason: `Multiple ${config.fieldLabel} fields detected; unable to determine a unique target.`
      };
    }
    const labelMatches = /* @__PURE__ */ new Set();
    for (const el of queryElements(doc, "input")) {
      if (!isEligibleInputCandidate(doc, el, config)) {
        continue;
      }
      const normalizedLabel = normalizeLabelText(getAccessibleLabel(doc, el));
      if (normalizedLabel && config.exactLabelPattern.test(normalizedLabel)) {
        labelMatches.add(el);
      }
    }
    const resolved = Array.from(labelMatches);
    if (resolved.length === 1 && resolved[0]) {
      return { status: "found", element: resolved[0], matchedBy: `label:${config.field}` };
    }
    if (resolved.length > 1) {
      return {
        status: "ambiguous",
        reason: `Multiple ${config.fieldLabel} fields detected; unable to determine a unique target.`
      };
    }
    return {
      status: "not_found",
      reason: `${config.fieldLabel} field could not be identified.`
    };
  }
  function setInputValueAndDispatchEvents(input, value) {
    if (typeof input.focus === "function") {
      input.focus();
    }
    const prototypeSetter = typeof HTMLInputElement !== "undefined" && input instanceof HTMLInputElement ? Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set : void 0;
    if (prototypeSetter) {
      prototypeSetter.call(input, value);
    } else {
      input.value = value;
    }
    if (typeof input.dispatchEvent === "function" && typeof Event === "function") {
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }
  }
  function populateMatchedField(doc, rawValue, config, emptyStatus = "missing_value") {
    const trimmedValue = rawValue.trim();
    if (!trimmedValue) {
      return {
        ok: false,
        status: emptyStatus,
        field: config.field,
        label: config.fieldLabel,
        message: `${config.fieldLabel} is missing from your profile.`
      };
    }
    const lookup = findUniqueInputField(doc, config);
    if (lookup.status !== "found") {
      return {
        ok: false,
        status: lookup.status === "ambiguous" ? "field_ambiguous" : "field_not_found",
        field: config.field,
        label: config.fieldLabel,
        message: lookup.reason
      };
    }
    const currentValue2 = (lookup.element.value ?? "").trim();
    if (currentValue2.length > 0) {
      return {
        ok: false,
        status: "already_populated",
        field: config.field,
        label: config.fieldLabel,
        message: "Field already contains a value.",
        matchedBy: lookup.matchedBy
      };
    }
    try {
      setInputValueAndDispatchEvents(lookup.element, trimmedValue);
      return {
        ok: true,
        status: "filled",
        field: config.field,
        label: config.fieldLabel,
        message: `${config.fieldLabel} filled successfully.`,
        matchedBy: lookup.matchedBy
      };
    } catch {
      return {
        ok: false,
        status: "failed",
        field: config.field,
        label: config.fieldLabel,
        message: "Autofill failed."
      };
    }
  }

  // src/adapters/workdayAdapter.ts
  var WORKDAY_JOBS_HOST_PATTERN = /^(?:[a-z0-9-]+\.)*myworkdayjobs\.com$/i;
  var WORKDAY_PORTAL_HOST_PATTERN = /^(?:[a-z0-9-]+\.)*myworkday\.com$/i;
  var WORKDAY_RECRUITING_PATH_PATTERN = /\/(?:recruiting|jobs?|careers|candidate|wday\/cxs|d\/task)(?:\/|$)/i;
  var WORKDAY_APPLICATION_PATH_PATTERN = /(?:^|\/)apply(?:\/|$)/i;
  var WORKDAY_APPLICATION_HASH_PATTERN = /^#\/?(?:.*\/)?apply(?:\/|\?|$)/i;
  var WORKDAY_APPLICATION_SELECTORS = [
    '[data-automation-id="applyManually"]',
    '[data-automation-id="workdayApplication"]',
    '[data-automation-id="applyFlow"]',
    '[data-automation-id="contactInformationPage"]',
    '[data-automation-id="myExperiencePage"]',
    '[data-automation-id="applicationQuestionsPage"]',
    '[data-automation-id="voluntaryDisclosuresPage"]',
    '[data-automation-id="selfIdentificationPage"]',
    '[data-automation-id^="formField-"]'
  ];
  var WORKDAY_RECRUITING_SELECTORS = [
    '[data-automation-id="jobPostingPage"]',
    '[data-automation-id="jobRequisitionTitle"]',
    '[data-automation-id="adventureButton"]',
    '[data-automation-id="jobPostingDescription"]'
  ];
  function parseHttpUrl2(rawUrl) {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }
  var WorkdayAdapter = class {
    id = "workday";
    displayName = "Workday";
    isSupportedUrl(url) {
      const parsed = parseHttpUrl2(url);
      if (!parsed) {
        return false;
      }
      return WORKDAY_JOBS_HOST_PATTERN.test(parsed.hostname) || WORKDAY_PORTAL_HOST_PATTERN.test(parsed.hostname);
    }
    getPageSignals(doc, url) {
      const signals = [];
      const parsed = parseHttpUrl2(url);
      if (parsed) {
        if (WORKDAY_JOBS_HOST_PATTERN.test(parsed.hostname)) {
          signals.push(`hostname:${parsed.hostname} (myworkdayjobs.com)`);
        } else if (WORKDAY_PORTAL_HOST_PATTERN.test(parsed.hostname)) {
          signals.push(`hostname:${parsed.hostname} (myworkday.com)`);
        }
        if (WORKDAY_APPLICATION_PATH_PATTERN.test(parsed.pathname) || WORKDAY_APPLICATION_HASH_PATTERN.test(parsed.hash)) {
          signals.push("path:application-route");
        } else if (WORKDAY_RECRUITING_PATH_PATTERN.test(parsed.pathname)) {
          signals.push("path:recruitment-route");
        }
      }
      if (doc) {
        for (const selector of WORKDAY_APPLICATION_SELECTORS) {
          if (doc.querySelector(selector)) {
            signals.push(`dom:${selector}`);
            break;
          }
        }
        for (const selector of WORKDAY_RECRUITING_SELECTORS) {
          if (doc.querySelector(selector)) {
            signals.push(`dom:${selector}`);
            break;
          }
        }
      }
      return signals;
    }
    detectFromUrl(url) {
      return this.evaluate(null, url);
    }
    detectFromDocument(doc, url) {
      return this.evaluate(doc, url);
    }
    evaluate(doc, url) {
      const parsed = parseHttpUrl2(url);
      if (!parsed) {
        return this.unsupportedResult(url, "URL is missing or malformed.");
      }
      const isJobsHost = WORKDAY_JOBS_HOST_PATTERN.test(parsed.hostname);
      const isPortalHost = WORKDAY_PORTAL_HOST_PATTERN.test(parsed.hostname);
      const signals = this.getPageSignals(doc, url);
      const hasDomApplicationSignal = Boolean(
        doc && WORKDAY_APPLICATION_SELECTORS.some((selector) => doc.querySelector(selector))
      );
      const hasDomRecruitingSignal = Boolean(
        doc && WORKDAY_RECRUITING_SELECTORS.some((selector) => doc.querySelector(selector))
      );
      if (!isJobsHost && !isPortalHost) {
        if (hasDomApplicationSignal) {
          return {
            platformId: this.id,
            platformName: this.displayName,
            isSupported: true,
            isApplicationPage: true,
            pageType: "application",
            reason: "Workday application form elements were detected on this page.",
            url,
            signals
          };
        }
        return this.unsupportedResult(url, "URL does not match a supported Workday domain.");
      }
      const hasUrlApplicationSignal = WORKDAY_APPLICATION_PATH_PATTERN.test(parsed.pathname) || WORKDAY_APPLICATION_HASH_PATTERN.test(parsed.hash);
      const hasUrlRecruitingSignal = WORKDAY_RECRUITING_PATH_PATTERN.test(parsed.pathname);
      if (hasUrlApplicationSignal || hasDomApplicationSignal) {
        return {
          platformId: this.id,
          platformName: this.displayName,
          isSupported: true,
          isApplicationPage: true,
          pageType: "application",
          reason: hasDomApplicationSignal ? "Workday domain and application form controls detected." : "Workday recruitment domain and application route (/apply) detected.",
          url,
          signals
        };
      }
      if (isJobsHost || hasUrlRecruitingSignal || hasDomRecruitingSignal) {
        return {
          platformId: this.id,
          platformName: this.displayName,
          isSupported: true,
          isApplicationPage: false,
          pageType: "job_board",
          reason: "Workday careers or job listing page detected. Open an application form to detect form fields.",
          url,
          signals
        };
      }
      return {
        platformId: this.id,
        platformName: this.displayName,
        isSupported: true,
        isApplicationPage: false,
        pageType: "portal",
        reason: "Workday tenant portal domain detected, but no recruitment or application page signals were found.",
        url,
        signals
      };
    }
    unsupportedResult(url, reason) {
      return {
        platformId: "unknown",
        platformName: "Unknown",
        isSupported: false,
        isApplicationPage: false,
        pageType: "unsupported",
        reason,
        url,
        signals: []
      };
    }
    autofillFirstName(doc, url, firstName) {
      return autofillWorkdayFirstName(doc, url, firstName, this);
    }
    autofillLastName(doc, url, lastName) {
      return autofillWorkdayLastName(doc, url, lastName, this);
    }
    autofillEmail(doc, url, email) {
      return autofillWorkdayEmail(doc, url, email, this);
    }
    autofillBasicFields(doc, url, values) {
      return autofillWorkdayFields(doc, url, values, this);
    }
  };
  var WORKDAY_FIRST_NAME_CONFIG = {
    field: "firstName",
    fieldLabel: "First Name",
    tier1Selectors: [
      'input[data-automation-id="legalNameSection_firstName"]',
      '[data-automation-id="legalNameSection_firstName"] input',
      '[data-automation-id="formField-legalNameSection_firstName"] input',
      'input[name="legalName--firstName"]',
      'input[id="legalName--firstName"]',
      'input[id="name--legalName--firstName"]'
    ],
    tier2Selectors: [
      'input[data-automation-id="firstName"]',
      '[data-automation-id="formField-firstName"] input',
      'input[autocomplete="given-name"]',
      'input[name="firstName"]',
      'input[id="firstName"]',
      'input[name="first_name"]',
      'input[id="first_name"]',
      'input[name="first-name"]',
      'input[id="first-name"]'
    ],
    exactLabelPattern: /^(?:legal\s+)?(?:first|given)\s*name$/i,
    negativePattern: /\b(?:last|middle|family|surname|full\s*name|fullname|preferred|emergency|reference|referral|manager|supervisor|email|phone|mobile|address|street|city|state|postal|zip|country)\b|(?:last|middle|family|surname|preferred)name/i,
    disallowedAutocomplete: /* @__PURE__ */ new Set([
      "family-name",
      "additional-name",
      "name",
      "email",
      "tel",
      "organization",
      "street-address",
      "postal-code",
      "username",
      "new-password",
      "current-password"
    ])
  };
  var WORKDAY_LAST_NAME_CONFIG = {
    field: "lastName",
    fieldLabel: "Last Name",
    tier1Selectors: [
      'input[data-automation-id="legalNameSection_lastName"]',
      '[data-automation-id="legalNameSection_lastName"] input',
      '[data-automation-id="formField-legalNameSection_lastName"] input',
      'input[name="legalName--lastName"]',
      'input[id="legalName--lastName"]',
      'input[id="name--legalName--lastName"]'
    ],
    tier2Selectors: [
      'input[data-automation-id="lastName"]',
      '[data-automation-id="formField-lastName"] input',
      'input[autocomplete="family-name"]',
      'input[name="lastName"]',
      'input[id="lastName"]',
      'input[name="last_name"]',
      'input[id="last_name"]',
      'input[name="last-name"]',
      'input[id="last-name"]',
      'input[name="surname"]',
      'input[id="surname"]'
    ],
    exactLabelPattern: /^(?:legal\s+)?(?:last|family)\s*name$|^surname$/i,
    negativePattern: /\b(?:first|middle|given|full\s*name|fullname|preferred|emergency|reference|referral|manager|supervisor|guardian|spouse|email|phone|mobile|address|street|city|state|postal|zip|country)\b|(?:first|middle|given|preferred)name/i,
    disallowedAutocomplete: /* @__PURE__ */ new Set([
      "given-name",
      "additional-name",
      "name",
      "email",
      "tel",
      "organization",
      "street-address",
      "postal-code",
      "username",
      "new-password",
      "current-password"
    ])
  };
  var WORKDAY_EMAIL_CONFIG = {
    field: "email",
    fieldLabel: "Email",
    tier1Selectors: [
      'input[data-automation-id="email"]',
      '[data-automation-id="email"] input',
      '[data-automation-id="formField-email"] input',
      'input[data-automation-id="contactInformation_email"]',
      '[data-automation-id="contactInformation_email"] input',
      'input[name="email"]',
      'input[id="email"]',
      'input[name="emailAddress"]',
      'input[id="emailAddress"]',
      'input[name="primaryEmail"]',
      'input[id="primaryEmail"]'
    ],
    tier2Selectors: [
      'input[autocomplete="email"]',
      'input[type="email"]',
      'input[name="email_address"]',
      'input[id="email_address"]',
      'input[name="email-address"]',
      'input[id="email-address"]'
    ],
    exactLabelPattern: /^(?:primary\s+)?e-?mail(?:\s+address)?$/i,
    negativePattern: /\b(?:secondary|alternate|alternative|other|backup|confirm|verify|reenter|re-enter|retype|emergency|reference|referral|manager|supervisor|recruiter|guardian|spouse|work\s*email|company\s*email|password|username|phone|mobile|first|last|middle|street\s*address|mailing\s*address|home\s*address|postal\s*address)\b|(?:secondary|alternate|alternative|backup|confirm|emergency|reference|referral|work|company|contact)email/i,
    allowedInputTypes: /* @__PURE__ */ new Set(["", "text", "email"]),
    disallowedAutocomplete: /* @__PURE__ */ new Set([
      "given-name",
      "family-name",
      "additional-name",
      "name",
      "tel",
      "organization",
      "street-address",
      "postal-code",
      "username",
      "new-password",
      "current-password"
    ])
  };
  function isWorkdayApplicationPage(doc, url, adapter) {
    if (!adapter.isSupportedUrl(url)) {
      return false;
    }
    const detection = adapter.detectFromDocument(doc, url);
    return detection.platformId === "workday" && detection.isSupported && detection.isApplicationPage;
  }
  function autofillWorkdayFirstName(doc, url, firstName, adapter = new WorkdayAdapter()) {
    if (!isWorkdayApplicationPage(doc, url, adapter)) {
      return {
        ok: false,
        status: "unsupported_page",
        field: "firstName",
        label: "First Name",
        message: "Autofill is only supported on Workday application pages."
      };
    }
    return populateMatchedField(doc, firstName, WORKDAY_FIRST_NAME_CONFIG, "missing_first_name");
  }
  function autofillWorkdayLastName(doc, url, lastName, adapter = new WorkdayAdapter()) {
    if (!isWorkdayApplicationPage(doc, url, adapter)) {
      return {
        ok: false,
        status: "unsupported_page",
        field: "lastName",
        label: "Last Name",
        message: "Autofill is only supported on Workday application pages."
      };
    }
    return populateMatchedField(doc, lastName, WORKDAY_LAST_NAME_CONFIG, "missing_value");
  }
  var WORKDAY_ACCOUNT_EMAIL_SECTION_SELECTORS = [
    '[data-automation-id="formField-email"]',
    '[data-automation-id="formField-emailAddress"]',
    '[data-automation-id="email"]',
    '[data-automation-id="emailAddress"]',
    '[data-automation-id="emailSection"]',
    '[data-automation-id="emailAddressSection"]',
    '[data-automation-id="contactInformation_email"]',
    '[data-automation-id="contactInformation_emailAddress"]',
    '[data-automation-id="accountEmail"]'
  ];
  var ACCOUNT_EMAIL_LABEL_SELECTORS = [
    "label",
    '[data-automation-id="formLabel"]',
    "dt",
    "h2",
    "h3",
    "h4",
    "p",
    "span",
    "div"
  ];
  var ACCOUNT_EMAIL_LABEL_PATTERN = /^(?:(?:primary|account)\s+)?e-?mail(?:\s+address)?$/i;
  var ACCOUNT_EMAIL_TEXT_PATTERN = /(?:^|[\s:(<])[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}(?:$|[\s:)>.,;])/i;
  var ACCOUNT_EMAIL_NEGATIVE_PATTERN = /(?:emergency|reference|referral|recruiter|secondary|alternate|alternative|backup|guardian|spouse)|\b(?:other\s*email|confirm|verify|reenter|re-enter|retype|manager|supervisor|hiring\s*(?:manager|team)|support|help|footer|privacy|legal\s*(?:notice|disclaimer)|work\s*email|company\s*email|corporate\s*email|contact\s*us)\b|(?:confirm|support|work|company|corporate)email/i;
  function isElementVisible(el) {
    const htmlEl = el;
    if (htmlEl.hidden === true || el.getAttribute?.("aria-hidden") === "true") {
      return false;
    }
    const inlineStyle = htmlEl.style;
    if (inlineStyle) {
      if (inlineStyle.display === "none" || inlineStyle.visibility === "hidden") {
        return false;
      }
    }
    if (typeof window !== "undefined" && typeof window.getComputedStyle === "function" && typeof Element !== "undefined" && el instanceof Element) {
      const computed = window.getComputedStyle(el);
      if (computed.display === "none" || computed.visibility === "hidden") {
        return false;
      }
    }
    return true;
  }
  function containerHasEditableEmailInput(doc, container) {
    if (typeof container.tagName === "string" && container.tagName.toUpperCase() === "INPUT") {
      return isEligibleInputCandidate(doc, container, WORKDAY_EMAIL_CONFIG);
    }
    if (typeof container.querySelectorAll === "function") {
      const inputs = container.querySelectorAll("input");
      for (const input of Array.from(inputs)) {
        if (isEligibleInputCandidate(doc, input, WORKDAY_EMAIL_CONFIG)) {
          return true;
        }
      }
    }
    return false;
  }
  function getElementMetadata(el) {
    return [
      el.id ?? "",
      el.getAttribute?.("data-automation-id") ?? "",
      el.getAttribute?.("aria-label") ?? "",
      el.className ?? ""
    ].join(" ");
  }
  function hasNegativeAccountEmailContext(el, textContent) {
    if (ACCOUNT_EMAIL_NEGATIVE_PATTERN.test(getElementMetadata(el))) {
      return true;
    }
    if (ACCOUNT_EMAIL_NEGATIVE_PATTERN.test(textContent)) {
      return true;
    }
    let ancestor = el.parentElement ?? null;
    for (let depth = 0; depth < 4 && ancestor; depth++) {
      if (ACCOUNT_EMAIL_NEGATIVE_PATTERN.test(getElementMetadata(ancestor))) {
        return true;
      }
      ancestor = ancestor.parentElement ?? null;
    }
    return false;
  }
  function elementContainsPlainTextEmail(el) {
    if (!isElementVisible(el)) {
      return false;
    }
    const innerText = el.innerText;
    if (typeof innerText === "string" && ACCOUNT_EMAIL_TEXT_PATTERN.test(innerText)) {
      return true;
    }
    if (typeof el.querySelectorAll === "function") {
      const descendants = el.querySelectorAll("*");
      for (const desc of Array.from(descendants)) {
        if (!isElementVisible(desc)) {
          continue;
        }
        const childCount = desc.children?.length ?? 0;
        if (childCount === 0) {
          const leafText = (desc.textContent ?? "").trim();
          if (leafText && ACCOUNT_EMAIL_TEXT_PATTERN.test(leafText)) {
            return true;
          }
        }
      }
    }
    const childNodes = el.childNodes;
    if (childNodes && childNodes.length > 0) {
      for (let i = 0; i < childNodes.length; i++) {
        const node = childNodes[i];
        if (node?.nodeType === 3 && node.nodeValue && ACCOUNT_EMAIL_TEXT_PATTERN.test(node.nodeValue)) {
          return true;
        }
      }
    }
    const rawText = (el.textContent ?? "").trim();
    return rawText.length > 0 && ACCOUNT_EMAIL_TEXT_PATTERN.test(rawText);
  }
  function isCandidateEmailLabelElement(labelEl) {
    if (!isElementVisible(labelEl)) {
      return false;
    }
    const rawText = (labelEl.textContent ?? "").trim();
    if (!rawText || rawText.length > 60) {
      return false;
    }
    const childElements = labelEl.children;
    if (childElements && childElements.length > 2) {
      return false;
    }
    const normalized = normalizeLabelText(rawText);
    if (!normalized || !ACCOUNT_EMAIL_LABEL_PATTERN.test(normalized)) {
      return false;
    }
    return !hasNegativeAccountEmailContext(labelEl, rawText);
  }
  function isCompactReadOnlyEmailContainer(doc, container) {
    if (!isElementVisible(container) || containerHasEditableEmailInput(doc, container)) {
      return false;
    }
    const text = (container.textContent ?? "").trim();
    if (!text || text.length > 240) {
      return false;
    }
    if (hasNegativeAccountEmailContext(container, text)) {
      return false;
    }
    if (typeof container.querySelectorAll === "function") {
      if (container.querySelectorAll("input").length > 0) {
        return false;
      }
      const distinctLabels = container.querySelectorAll('label, [data-automation-id="formLabel"], dt');
      if (distinctLabels.length > 1) {
        return false;
      }
    }
    return true;
  }
  function detectWorkdayAccountEmailDisplay(doc) {
    for (const selector of WORKDAY_ACCOUNT_EMAIL_SECTION_SELECTORS) {
      for (const section of queryElements(doc, selector)) {
        if (!isElementVisible(section) || containerHasEditableEmailInput(doc, section)) {
          continue;
        }
        const text = (section.textContent ?? "").trim();
        if (!text || text.length > 240) {
          continue;
        }
        if (hasNegativeAccountEmailContext(section, text)) {
          continue;
        }
        if (elementContainsPlainTextEmail(section)) {
          return { found: true, matchedBy: `account-email:${selector}` };
        }
      }
    }
    for (const selector of ACCOUNT_EMAIL_LABEL_SELECTORS) {
      for (const labelEl of queryElements(doc, selector)) {
        if (!isCandidateEmailLabelElement(labelEl)) {
          continue;
        }
        const sibling = labelEl.nextElementSibling;
        if (sibling && isElementVisible(sibling) && !containerHasEditableEmailInput(doc, sibling)) {
          const siblingText = (sibling.textContent ?? "").trim();
          if (siblingText.length > 0 && siblingText.length <= 200 && !hasNegativeAccountEmailContext(sibling, siblingText) && elementContainsPlainTextEmail(sibling)) {
            return { found: true, matchedBy: `account-email:sibling:${selector}` };
          }
        }
        const parent = labelEl.parentElement;
        if (parent) {
          if (isCompactReadOnlyEmailContainer(doc, parent) && elementContainsPlainTextEmail(parent)) {
            return { found: true, matchedBy: `account-email:parent:${selector}` };
          }
          const parentSibling = parent.nextElementSibling;
          if (parentSibling && isElementVisible(parentSibling) && !containerHasEditableEmailInput(doc, parentSibling)) {
            const parentSiblingText = (parentSibling.textContent ?? "").trim();
            if (parentSiblingText.length > 0 && parentSiblingText.length <= 200 && !hasNegativeAccountEmailContext(parentSibling, parentSiblingText) && elementContainsPlainTextEmail(parentSibling)) {
              return { found: true, matchedBy: `account-email:parent-sibling:${selector}` };
            }
          }
          const grandParent = parent.parentElement;
          if (grandParent && isCompactReadOnlyEmailContainer(doc, grandParent) && elementContainsPlainTextEmail(grandParent)) {
            return { found: true, matchedBy: `account-email:grandparent:${selector}` };
          }
        }
      }
    }
    return { found: false };
  }
  function resolveAndPopulateWorkdayEmail(doc, email) {
    const editableLookup = findUniqueInputField(doc, WORKDAY_EMAIL_CONFIG);
    if (editableLookup.status === "ambiguous") {
      return {
        ok: false,
        status: "field_ambiguous",
        field: "email",
        label: "Email",
        message: editableLookup.reason
      };
    }
    if (editableLookup.status === "found") {
      return populateMatchedField(doc, email, WORKDAY_EMAIL_CONFIG, "missing_value");
    }
    const accountEmail = detectWorkdayAccountEmailDisplay(doc);
    if (accountEmail.found) {
      return {
        ok: true,
        status: "account_email_present",
        field: "email",
        label: "Email",
        message: "Already provided by Workday.",
        ...accountEmail.matchedBy ? { matchedBy: accountEmail.matchedBy } : {}
      };
    }
    if (!email.trim()) {
      return {
        ok: false,
        status: "missing_value",
        field: "email",
        label: "Email",
        message: "Email is missing from your profile."
      };
    }
    return {
      ok: false,
      status: "field_not_found",
      field: "email",
      label: "Email",
      message: "Email field could not be identified."
    };
  }
  function autofillWorkdayEmail(doc, url, email, adapter = new WorkdayAdapter()) {
    if (!isWorkdayApplicationPage(doc, url, adapter)) {
      return {
        ok: false,
        status: "unsupported_page",
        field: "email",
        label: "Email",
        message: "Autofill is only supported on Workday application pages."
      };
    }
    return resolveAndPopulateWorkdayEmail(doc, email);
  }
  function autofillWorkdayFields(doc, url, values, adapter = new WorkdayAdapter()) {
    if (!isWorkdayApplicationPage(doc, url, adapter)) {
      return {
        ok: false,
        results: [
          {
            ok: false,
            status: "unsupported_page",
            field: "firstName",
            label: "First Name",
            message: "Unsupported page."
          },
          {
            ok: false,
            status: "unsupported_page",
            field: "lastName",
            label: "Last Name",
            message: "Unsupported page."
          },
          {
            ok: false,
            status: "unsupported_page",
            field: "email",
            label: "Email",
            message: "Unsupported page."
          }
        ]
      };
    }
    const results = [
      populateMatchedField(doc, values.firstName, WORKDAY_FIRST_NAME_CONFIG, "missing_first_name"),
      populateMatchedField(doc, values.lastName, WORKDAY_LAST_NAME_CONFIG, "missing_value"),
      resolveAndPopulateWorkdayEmail(doc, values.email)
    ];
    return {
      ok: results.some((item) => item.ok),
      results
    };
  }

  // src/adapters/registry.ts
  var ATS_ADAPTERS = [
    new WorkdayAdapter(),
    new GreenhouseAdapter()
  ];
  function createUnsupportedDetectionResult(url, reason = INITIAL_DETECTION_STATE.reason) {
    return {
      platformId: "unknown",
      platformName: "Unknown",
      isSupported: false,
      isApplicationPage: false,
      pageType: "unsupported",
      reason,
      url,
      signals: []
    };
  }
  function detectPlatformInDocument(doc, url) {
    const trimmedUrl = url.trim();
    if (!trimmedUrl) {
      return createUnsupportedDetectionResult("", "No page URL available for platform detection.");
    }
    for (const adapter of ATS_ADAPTERS) {
      const result = adapter.detectFromDocument(doc, trimmedUrl);
      if (result.isSupported) {
        return result;
      }
    }
    return createUnsupportedDetectionResult(
      trimmedUrl,
      "This website is not a supported Workday or Greenhouse recruitment platform."
    );
  }

  // src/automation/diagnostics.ts
  var EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
  var PHONE_RE = /\+?\d[\d\s().-]{7,}\d/g;
  function redactPersonalInformation(value) {
    return (value || "").replace(EMAIL_RE, "[redacted-email]").replace(PHONE_RE, "[redacted-phone]");
  }
  function recordStartDiagnostic(entry) {
    const redacted = {
      documentId: entry.documentId,
      sessionId: entry.sessionId,
      previousState: entry.previousState,
      newState: entry.newState,
      workflowStage: entry.workflowStage,
      evidence: entry.evidence.map((item) => redactPersonalInformation(item)),
      discoveredFields: entry.discoveredFields,
      resolvedFields: entry.resolvedFields,
      verifiedFields: entry.verifiedFields,
      navigationDecision: entry.navigationDecision,
      blockingReason: redactPersonalInformation(entry.blockingReason)
    };
    try {
      console.info("[katomation-start]", JSON.stringify(redacted));
    } catch {
    }
  }
  function recordFieldDiagnostic(entry) {
    const redacted = {
      detectedQuestion: redactPersonalInformation(entry.detectedQuestion),
      predictedCategory: entry.predictedCategory,
      answerSource: entry.answerSource,
      controlType: entry.controlType,
      interactionAction: entry.interactionAction,
      verification: entry.verification,
      failureReason: redactPersonalInformation(entry.failureReason)
    };
    try {
      console.info("[katomation-field]", JSON.stringify(redacted));
    } catch {
    }
  }

  // src/automation/dateFill.ts
  var MONTH_NAMES = [
    "january",
    "february",
    "march",
    "april",
    "may",
    "june",
    "july",
    "august",
    "september",
    "october",
    "november",
    "december"
  ];
  function padMonth(value) {
    return String(value).padStart(2, "0");
  }
  function parseMonthYear(value) {
    const text = (value || "").trim();
    if (!text || /present|current|now/i.test(text)) {
      return null;
    }
    const iso = text.match(/^(\d{4})-(\d{2})(?:-\d{2})?$/);
    if (iso?.[1] && iso[2]) {
      return { year: iso[1], month: iso[2] };
    }
    const slash = text.match(/^(\d{1,2})\/(\d{4})$/);
    if (slash?.[1] && slash[2]) {
      return { month: padMonth(Number(slash[1])), year: slash[2] };
    }
    const named = text.match(/^([A-Za-z]+)\.?\s+(\d{4})$/);
    const namedMonth = named?.[1];
    const namedYear = named?.[2];
    if (namedMonth && namedYear) {
      const index = MONTH_NAMES.findIndex((name) => name.startsWith(namedMonth.toLowerCase().slice(0, 3)));
      if (index >= 0) {
        return { month: padMonth(index + 1), year: namedYear };
      }
    }
    const yearOnly = text.match(/^(\d{4})$/);
    if (yearOnly?.[1]) {
      return { month: "", year: yearOnly[1] };
    }
    return null;
  }
  function formatMonthYear(value) {
    if (value.month && value.year) {
      return `${value.month}/${value.year}`;
    }
    return value.year || "";
  }
  function dateRoot(el) {
    return el.closest('[data-automation-id^="formField-"]') || el.closest('[data-automation-id*="date" i]') || el.closest("fieldset, div") || el;
  }
  function monthInput(root) {
    return root.querySelector(
      'input[data-automation-id="dateSectionMonth-input"], input[aria-label*="month" i], input[placeholder*="MM" i], input[id*="month" i]'
    );
  }
  function yearInput(root) {
    return root.querySelector(
      'input[data-automation-id="dateSectionYear-input"], input[aria-label*="year" i], input[placeholder*="YYYY" i], input[id*="year" i]'
    );
  }
  function isDateWidget(el) {
    const root = dateRoot(el);
    if (monthInput(root) && yearInput(root)) {
      return true;
    }
    if (el instanceof HTMLInputElement && (el.type === "month" || el.type === "date")) {
      return true;
    }
    const hint = `${el.getAttribute("placeholder") || ""} ${el.getAttribute("aria-label") || ""} ${el.getAttribute("data-automation-id") || ""}`;
    return /mm\s*\/\s*yyyy|datesection/i.test(hint);
  }
  function readMonthYear(el) {
    const root = dateRoot(el);
    const month = monthInput(root);
    const year = yearInput(root);
    if (month && year) {
      const monthValue = (month.value || "").trim();
      const yearValue = (year.value || "").trim();
      if (!monthValue && !yearValue) {
        return "";
      }
      if (monthValue && yearValue) {
        return `${monthValue.padStart(2, "0")}/${yearValue}`;
      }
      return `${monthValue}${yearValue}`.trim();
    }
    if (el instanceof HTMLInputElement) {
      return (el.value || "").trim();
    }
    return "";
  }
  function setNative(input, value) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    if (setter) {
      setter.call(input, value);
    } else {
      input.value = value;
    }
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    input.dispatchEvent(new Event("blur", { bubbles: true }));
  }
  function acceptedMonthYear(el, expected) {
    const current = parseMonthYear(readMonthYear(el));
    if (!current) {
      return false;
    }
    if (expected.year && current.year !== expected.year) {
      return false;
    }
    if (expected.month && current.month !== expected.month) {
      return false;
    }
    return Boolean(current.year);
  }
  async function fillDateControl(el, value) {
    if (/present|current|now/i.test(value)) {
      const root2 = dateRoot(el);
      const month2 = monthInput(root2);
      const year2 = yearInput(root2);
      if (month2 && year2) {
        return false;
      }
      if (el instanceof HTMLInputElement) {
        setNative(el, "Present");
        return /present/i.test(el.value);
      }
      return false;
    }
    const parsed = parseMonthYear(value);
    if (!parsed || !parsed.year) {
      return false;
    }
    const root = dateRoot(el);
    const month = monthInput(root);
    const year = yearInput(root);
    if (month && year) {
      if (parsed.month) {
        setNative(month, parsed.month);
        if (month.value !== parsed.month && month.value !== String(Number(parsed.month))) {
          setNative(month, String(Number(parsed.month)));
        }
      }
      setNative(year, parsed.year);
      await new Promise((resolve) => setTimeout(resolve, 80));
      return acceptedMonthYear(el, parsed);
    }
    if (el instanceof HTMLInputElement && el.type === "month") {
      setNative(el, `${parsed.year}-${parsed.month || "01"}`);
      return el.value.startsWith(parsed.year) && (!parsed.month || el.value.endsWith(parsed.month));
    }
    if (el instanceof HTMLInputElement && el.type === "date") {
      return false;
    }
    if (el instanceof HTMLInputElement) {
      const placeholder = `${el.placeholder || ""} ${el.getAttribute("aria-label") || ""}`;
      const formatted = /yyyy-mm/i.test(placeholder) ? `${parsed.year}-${parsed.month}` : formatMonthYear(parsed);
      setNative(el, formatted);
      await new Promise((resolve) => setTimeout(resolve, 80));
      return acceptedMonthYear(el, parsed) || el.value === formatted;
    }
    return false;
  }

  // src/automation/degreeMatch.ts
  var DEGREE_HINT = /bachelor|b\.?\s*tech|btech|b\.?\s*e\.?\b|beng|b\.?\s*eng|b\.?\s*s\.?\b|bsc|mba|m\.?\s*tech|master of|degree/i;
  function norm(value) {
    return (value || "").replace(/\s+/g, " ").trim().toLowerCase();
  }
  function looksLikeDegree(value) {
    return DEGREE_HINT.test(value || "");
  }
  function degreeFamily(value) {
    const text = norm(value);
    const compact = text.replace(/\./g, "");
    if (!text) {
      return "";
    }
    if (/\bb\.?\s*tech\b|\bbtech\b|bachelor of technology/.test(text) || /\bbtech\b|bachelor of technology/.test(compact)) {
      return "btech";
    }
    if (/bachelor of engineering|\bbeng\b|\bb\.?\s*eng\b|\bb\.e\.?\b|(^|\s)be(\s|$)/.test(text) || /\bbeng\b|(^|\s)be(\s|$)/.test(compact)) {
      return "be";
    }
    if (/bachelor of science|\bbsc\b|\bb\.?\s*sc\b|\bb\.s\.?\b|(^|\s)bs(\s|$)|\(bs\)/.test(text) || /\bbsc\b|(^|\s)bs(\s|$)/.test(compact)) {
      return "bs";
    }
    if (/bachelor of arts|\bba\b|\bb\.a\.?\b/.test(text)) {
      return "ba";
    }
    if (/bachelor of commerce|\bbcom\b|\bb\.com\b/.test(text)) {
      return "bcom";
    }
    if (/\bmba\b|master of business/.test(text)) {
      return "mba";
    }
    if (/\bm\.?\s*tech\b|\bmtech\b|master of technology/.test(text)) {
      return "mtech";
    }
    if (/master of science|\bmsc\b|\bm\.s\.?\b/.test(text)) {
      return "ms";
    }
    if (/bachelor'?s?( degree)?$|^bachelors?( degree)?$|^undergraduate( degree)?$/.test(text)) {
      return "bachelor";
    }
    if (text.includes("bachelor") && !/(science|arts|commerce|technology|engineering)/.test(text)) {
      return "bachelor";
    }
    return "";
  }
  function degreeRank(option, verifiedFamily) {
    const family = degreeFamily(option);
    const label = norm(option);
    if (verifiedFamily === "btech") {
      if (family === "btech" && /\bb\.?\s*tech\b|\bbtech\b/.test(label)) {
        return [0, 0];
      }
      if (family === "btech") {
        return [0, 1];
      }
      if (family === "be") {
        return [1, 0];
      }
      if (family === "bachelor") {
        return [2, 0];
      }
      return null;
    }
    if (verifiedFamily === "be") {
      if (family === "be") {
        return [0, 0];
      }
      if (family === "btech") {
        return [1, 0];
      }
      if (family === "bachelor") {
        return [2, 0];
      }
      return null;
    }
    if (verifiedFamily) {
      if (family === verifiedFamily) {
        return [0, 0];
      }
      if (["bs", "ba", "bcom"].includes(verifiedFamily) && family === "bachelor") {
        return [1, 0];
      }
      return null;
    }
    return null;
  }
  function matchDegreeOption(answer, options) {
    const target = norm(answer);
    if (!target || options.length === 0) {
      return null;
    }
    const exact = options.find((option) => norm(option) === target);
    if (exact) {
      return exact;
    }
    const family = degreeFamily(answer);
    const ranked = options.map((option) => ({ option, rank: degreeRank(option, family) })).filter((item) => item.rank !== null).sort((left, right) => left.rank[0] - right.rank[0] || left.rank[1] - right.rank[1]);
    const best = ranked[0];
    if (best) {
      return best.option;
    }
    return null;
  }
  function degreeMatches(option, desired) {
    if (!looksLikeDegree(option) && !looksLikeDegree(desired)) {
      return false;
    }
    if (norm(option) === norm(desired)) {
      return true;
    }
    const matched = matchDegreeOption(desired, [option]);
    return Boolean(matched);
  }

  // src/automation/controlDispatcher.ts
  var SOURCE_EQUIVALENTS = [
    "company careers site",
    "corporate careers site",
    "careers website",
    "career page",
    "company website",
    "corporate website",
    "employer website",
    "career portal",
    "company career site"
  ];
  function isCareerFairOption(value) {
    return /\b(career fair|job fair|campus fair|university fair|recruiting event|career event)\b/i.test(value);
  }
  function isCareersSiteOption(value) {
    const text = value.trim().toLowerCase();
    if (!text || isCareerFairOption(text)) {
      return false;
    }
    if (SOURCE_EQUIVALENTS.includes(text)) {
      return true;
    }
    return /\b((company |corporate |employer )?(careers?|career) (site|website|page|portal)|company website|corporate website|employer website)\b/i.test(
      text
    ) || /\b[\w.&-]+ career page\b/i.test(text);
  }
  var PLACEHOLDER = /^(select|select\.\.\.|select one|choose|choose\.\.\.|search|type to search|--|-|n\/a|0 items selected)?$/i;
  function textOf(el) {
    return (el?.textContent || "").replace(/\s+/g, " ").trim();
  }
  function cssEscape(value) {
    if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
      return CSS.escape(value);
    }
    return value.replace(/["\\]/g, "\\$&");
  }
  function visible(el) {
    let current = el;
    while (current) {
      const html = current;
      if (html.hidden || current.getAttribute("aria-hidden") === "true") {
        return false;
      }
      const style = typeof window !== "undefined" ? window.getComputedStyle(html) : null;
      if (style && (style.display === "none" || style.visibility === "hidden")) {
        return false;
      }
      current = current.parentElement;
    }
    return true;
  }
  function dispatch(el) {
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    el.dispatchEvent(new Event("blur", { bubbles: true }));
  }
  function setNativeValue(el, value) {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (setter) {
      setter.call(el, value);
    } else {
      el.value = value;
    }
    dispatch(el);
  }
  function sourceMatches(option, desired) {
    const left = option.trim().toLowerCase();
    const right = desired.trim().toLowerCase();
    if (!left || !right) {
      return false;
    }
    if (left === right) {
      return true;
    }
    const desiredIsSource = isCareersSiteOption(right) || SOURCE_EQUIVALENTS.some((item) => right === item);
    if (desiredIsSource) {
      if (/^(company website|corporate website|employer website|website|job board|social media|other|source|job sites)$/i.test(left)) {
        return false;
      }
      return isCareersSiteOption(left);
    }
    if (isCareerFairOption(left) || isCareerFairOption(right)) {
      return left === right;
    }
    if (right === "yes" || right === "true") {
      return left === "yes" || left.startsWith("yes");
    }
    if (right === "no" || right === "false") {
      return left === "no" || left.startsWith("no");
    }
    if (right.includes("mobile")) {
      return left.includes("mobile") || left.includes("cell");
    }
    if (right.includes("+91") || right === "91" || right.includes("india")) {
      return left.includes("+91") || left.includes("india") || left === "91";
    }
    if (looksLikeDegree(left) || looksLikeDegree(right)) {
      return degreeMatches(option, desired) || degreeMatches(desired, option);
    }
    return left.includes(right) || right.includes(left);
  }
  function nearbyListbox(el) {
    const controls = el.getAttribute("aria-controls") || el.getAttribute("list");
    if (controls) {
      const list = el.ownerDocument.getElementById(controls);
      if (list) {
        return list;
      }
    }
    const container = el.closest('[data-automation-id*="formField"], [data-uxi-widget-type], .select, .dropdown, fieldset');
    return container?.querySelector('[role="listbox"], [role="tree"], [data-automation-id*="promptOption"], [data-automation-id*="prompt"]') || null;
  }
  function questionLooksLikeDropdown(el) {
    const label = `${el.getAttribute("aria-label") || ""} ${el.getAttribute("placeholder") || ""} ${el.id || ""} ${el.getAttribute("name") || ""}`;
    const wrapping = el.closest("label")?.textContent || "";
    const nearby = el.closest("div,fieldset,section")?.querySelector('label, legend, [data-automation-id="formLabel"]')?.textContent || "";
    const automation = `${el.getAttribute("data-automation-id") || ""} ${el.id || ""} ${el.closest('[data-automation-id^="formField-"]')?.getAttribute("data-automation-id") || ""}`;
    return /how did you hear|source|country phone code|device type|previously worked|former employee|phone-device-type|selectinput/i.test(
      `${label} ${wrapping} ${nearby} ${automation}`
    );
  }
  function detectControlKind(el) {
    if (el instanceof HTMLInputElement && el.type === "file") {
      return "file";
    }
    if (el instanceof HTMLSelectElement) {
      return el.multiple ? "multiselect" : "select";
    }
    if (el instanceof HTMLInputElement && (el.type === "radio" || el.getAttribute("role") === "radio")) {
      return "radio";
    }
    if (el.getAttribute("role") === "radio") {
      return "radio";
    }
    if (el instanceof HTMLInputElement && el.type === "checkbox") {
      return "checkbox";
    }
    if (el instanceof HTMLInputElement && (el.type === "date" || el.type === "month")) {
      return "date";
    }
    if (isDateWidget(el)) {
      return "date";
    }
    const role = (el.getAttribute("role") || "").toLowerCase();
    const hasPopup = (el.getAttribute("aria-haspopup") || "").toLowerCase();
    const autocomplete = (el.getAttribute("aria-autocomplete") || "").toLowerCase();
    const widget = `${el.getAttribute("data-automation-id") || ""} ${el.getAttribute("data-uxi-widget-type") || ""} ${el.closest("[data-uxi-widget-type]")?.getAttribute("data-uxi-widget-type") || ""}`.toLowerCase();
    const listbox = nearbyListbox(el);
    const buttonText3 = textOf(el);
    const looksDropdown = role === "combobox" || role === "listbox" || hasPopup === "listbox" || hasPopup === "menu" || hasPopup === "tree" || autocomplete === "list" || autocomplete === "both" || /select|dropdown|combobox|multiselect|prompt|selectinput|phone-device-type|phonetype/.test(widget) || Boolean(listbox) || el instanceof HTMLInputElement && questionLooksLikeDropdown(el) || el.tagName.toLowerCase() === "button" && (questionLooksLikeDropdown(el) || PLACEHOLDER.test(buttonText3) || /select one/i.test(buttonText3));
    if ((el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) && (el.readOnly || el.disabled) && !looksDropdown) {
      return "readonly";
    }
    if (looksDropdown) {
      const formField = el.closest('[data-automation-id^="formField-"]');
      const hierarchical = Boolean(listbox?.querySelector('[data-category], [aria-haspopup="true"], [role="treeitem"]')) || Boolean(formField?.querySelector('[role="tree"], [data-category], [aria-haspopup="tree"]')) || /source|how did you hear/i.test(
        `${el.id || ""} ${el.getAttribute("data-automation-id") || ""} ${formField?.textContent || ""}`
      );
      if (el instanceof HTMLInputElement && !el.readOnly) {
        return "searchable-dropdown";
      }
      return hierarchical ? "hierarchical-dropdown" : "custom-dropdown";
    }
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      return "text";
    }
    if (el.isContentEditable) {
      return "text";
    }
    if (el.tagName.toLowerCase() === "button" && (hasPopup || role === "combobox")) {
      return "custom-dropdown";
    }
    return "unknown";
  }
  function optionNodes(doc, control) {
    const roots = [];
    if (control) {
      const list = nearbyListbox(control);
      if (list) {
        roots.push(list);
      }
      const owned = control.getAttribute("aria-controls") || control.getAttribute("aria-owns");
      if (owned) {
        const node = doc.getElementById(owned);
        if (node) {
          roots.push(node);
        }
      }
    }
    const scope = roots[0] || doc;
    return Array.from(
      scope.querySelectorAll(
        '[role="option"], [role="treeitem"], [data-automation-id="promptOption"], [data-automation-id*="promptOption"], [data-automation-id="menuItem"], [role="listbox"] li, [role="menu"] [role="menuitem"], .select-option'
      )
    ).filter(visible);
  }
  async function waitForOptions(doc, timeoutMs = 1600, previous = [], control) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const options = optionNodes(doc, control);
      const labels = options.map((opt) => optionLabel(opt));
      if (options.length > 0 && (previous.length === 0 || labels.some((label) => !previous.includes(label)))) {
        return options;
      }
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
    const scoped = optionNodes(doc, control);
    return scoped.length > 0 ? scoped : optionNodes(doc);
  }
  function optionLabel(el) {
    return textOf(el) || el.getAttribute("aria-label") || "";
  }
  function optionClickTarget(el) {
    return el.querySelector('[data-automation-id="promptOption"], [data-automation-id*="promptOption"]') || el;
  }
  function workdayPromptSelection(el) {
    const formField = el.closest('[data-automation-id^="formField-"], [data-automation-id="multiselectInputContainer"]') || el.parentElement;
    if (!formField) {
      return "";
    }
    const selected = Array.from(
      formField.querySelectorAll(
        '[data-automation-id="selectedItem"], [data-automation-id*="selectedItem"], [data-automation-id="promptAriaInstruction"]'
      )
    ).map((node) => textOf(node)).filter((text) => text && !PLACEHOLDER.test(text) && !/items selected/i.test(text));
    if (selected.length > 0) {
      return selected[0] || "";
    }
    const nearby = textOf(formField);
    if (/0 items selected/i.test(nearby)) {
      return "";
    }
    return "";
  }
  function isCategoryOption(el) {
    const label = optionLabel(el).toLowerCase();
    return el.getAttribute("aria-haspopup") === "true" || el.getAttribute("aria-expanded") !== null || el.getAttribute("data-category") !== null || /^(company website|corporate website|job board|social media|other|website|source|job sites)$/i.test(label);
  }
  function selectedValue(el) {
    if (el instanceof HTMLSelectElement) {
      return el.selectedOptions[0]?.text.trim() || el.value;
    }
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      return el.value.trim();
    }
    return textOf(el) || el.getAttribute("aria-label") || "";
  }
  function valueAccepted(el, desired) {
    const current = selectedValue(el);
    if (!current || PLACEHOLDER.test(current)) {
      return false;
    }
    return sourceMatches(current, desired);
  }
  async function fillNativeSelect(select, value) {
    const options = Array.from(select.options);
    const degreeChoice = looksLikeDegree(value) ? matchDegreeOption(
      value,
      options.map((opt) => opt.text.trim()).filter(Boolean)
    ) : null;
    const match = options.find((opt) => opt.text.trim() === value || opt.value === value) || (degreeChoice ? options.find((opt) => opt.text.trim() === degreeChoice) : void 0) || options.find((opt) => sourceMatches(opt.text, value) || sourceMatches(opt.value, value));
    if (!match) {
      return false;
    }
    match.selected = true;
    select.value = match.value || match.text;
    dispatch(select);
    return sourceMatches(select.selectedOptions[0]?.text || select.value, value);
  }
  function radioGroup(doc, el) {
    if (el instanceof HTMLInputElement && el.type === "radio" && el.name) {
      return Array.from(doc.querySelectorAll(`input[type="radio"][name="${cssEscape(el.name)}"]`));
    }
    const explicit = el.closest('fieldset, [role="radiogroup"], [data-automation-id*="radio"]');
    if (explicit) {
      return Array.from(explicit.querySelectorAll('input[type="radio"], [role="radio"]'));
    }
    let current = el.parentElement;
    while (current && current !== doc.body) {
      const radios = Array.from(current.querySelectorAll('input[type="radio"], [role="radio"]'));
      if (radios.length >= 2) {
        return radios;
      }
      current = current.parentElement;
    }
    return [el];
  }
  function radioLabel(radio) {
    return (radio.closest("label")?.textContent || radio.getAttribute("aria-label") || radio.value || textOf(radio)).replace(/\s+/g, " ").trim();
  }
  async function fillRadioGroup(doc, el, value) {
    const radios = radioGroup(doc, el);
    const target = radios.find((radio) => sourceMatches(radioLabel(radio), value));
    if (!target) {
      return false;
    }
    const clickable = target.closest("label") || target;
    clickable.click();
    if (target instanceof HTMLInputElement) {
      target.checked = true;
    } else {
      target.setAttribute("aria-checked", "true");
    }
    dispatch(target);
    if (target instanceof HTMLInputElement) {
      return target.checked && sourceMatches(radioLabel(target), value);
    }
    return target.getAttribute("aria-checked") === "true";
  }
  async function fillCheckbox(el, value) {
    const box = el;
    const shouldCheck = /^(yes|true|1|on)$/i.test(value);
    if (box.checked !== shouldCheck) {
      box.click();
    }
    box.checked = shouldCheck;
    dispatch(box);
    return box.checked === shouldCheck;
  }
  async function fillMultiSelect(select, value) {
    const wanted = value.split(/[,;|]/).map((item) => item.trim()).filter(Boolean);
    let matched = 0;
    for (const option of Array.from(select.options)) {
      const on = wanted.some((item) => sourceMatches(option.text, item));
      option.selected = on;
      if (on) {
        matched += 1;
      }
    }
    dispatch(select);
    return matched > 0;
  }
  function pickOption(options, value, allowCategory = false) {
    const labels = options.map((opt) => optionLabel(opt));
    const degreeChoice = looksLikeDegree(value) ? matchDegreeOption(value, labels) : null;
    return options.find((opt) => optionLabel(opt).toLowerCase() === value.toLowerCase()) || (degreeChoice ? options.find((opt) => optionLabel(opt) === degreeChoice) : void 0) || options.find((opt) => (allowCategory || !isCategoryOption(opt)) && sourceMatches(optionLabel(opt), value));
  }
  async function fillDropdown(doc, el, value, searchable) {
    const control = el;
    control.click();
    let options = await waitForOptions(doc, 1600, [], control);
    if (searchable && el instanceof HTMLInputElement && !el.readOnly) {
      setNativeValue(el, value);
      await new Promise((resolve) => setTimeout(resolve, 80));
      const filtered = await waitForOptions(doc, 800, [], control);
      if (filtered.length > 0 && pickOption(filtered, value)) {
        options = filtered;
      } else if (filtered.length === 0 || !pickOption(filtered, value)) {
        setNativeValue(el, "");
        await new Promise((resolve) => setTimeout(resolve, 80));
        const resetOptions = await waitForOptions(doc, 600, [], control);
        if (resetOptions.length > 0) {
          options = resetOptions;
        } else if (filtered.length > 0) {
          options = filtered;
        }
      }
    }
    let match = pickOption(options, value);
    if (!match) {
      const categories = options.filter(
        (opt) => isCategoryOption(opt) || /website|career|company|corporate|portal/.test(optionLabel(opt).toLowerCase())
      );
      for (const category of categories) {
        const before = optionNodes(doc, control).map((opt) => optionLabel(opt));
        category.click();
        const nested = await waitForOptions(doc, 900, before, control);
        match = pickOption(nested, value) || nested.find((opt) => sourceMatches(optionLabel(opt), value) && !isCategoryOption(opt));
        if (match) {
          break;
        }
      }
    }
    if (!match) {
      return false;
    }
    optionClickTarget(match).click();
    await new Promise((resolve) => setTimeout(resolve, 80));
    const optionText = optionLabel(match);
    if (el instanceof HTMLInputElement) {
      if (!sourceMatches(el.value, optionText)) {
        setNativeValue(el, optionText);
      }
      el.dataset.selected = optionText;
    }
    const selected = readControlValue(control) || selectedValue(control);
    const listOpen = optionNodes(doc, control).length > 0 && control.getAttribute("aria-expanded") === "true";
    if (listOpen && !valueAccepted(control, optionText) && !valueAccepted(control, value)) {
      return false;
    }
    if (searchable && el instanceof HTMLInputElement) {
      const chosen = el.dataset.selected || selected;
      return Boolean(chosen) && (sourceMatches(chosen, optionText) || sourceMatches(chosen, value) || sourceMatches(optionText, value));
    }
    return valueAccepted(control, optionText) || valueAccepted(control, value) || sourceMatches(selected, optionText);
  }
  async function interactWithControl(doc, el, value) {
    const kind = detectControlKind(el);
    if (kind === "file" || kind === "readonly") {
      return Boolean(selectedValue(el));
    }
    if (kind === "select" && el instanceof HTMLSelectElement) {
      return fillNativeSelect(el, value);
    }
    if (kind === "multiselect" && el instanceof HTMLSelectElement) {
      return fillMultiSelect(el, value);
    }
    if (kind === "radio") {
      return fillRadioGroup(doc, el, value);
    }
    if (kind === "checkbox") {
      return fillCheckbox(el, value);
    }
    if (kind === "date") {
      return fillDateControl(el, value);
    }
    if (kind === "custom-dropdown" || kind === "hierarchical-dropdown" || kind === "searchable-dropdown") {
      const searchable = kind === "searchable-dropdown" || el instanceof HTMLInputElement && !el.readOnly;
      return fillDropdown(doc, el, value, searchable);
    }
    if (kind === "text") {
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
        if (el.readOnly || el.disabled) {
          return Boolean(el.value);
        }
        if (isDateWidget(el) || /^\d{1,2}\/\d{4}$/.test(value) || /^\d{4}-\d{2}$/.test(value)) {
          return fillDateControl(el, value);
        }
        setNativeValue(el, value);
        return el.value === value;
      }
      if (el.isContentEditable) {
        el.textContent = value;
        dispatch(el);
        return textOf(el).includes(value.slice(0, 12));
      }
    }
    return false;
  }
  function readControlValue(el) {
    const kind = detectControlKind(el);
    if (kind === "radio") {
      const radios = radioGroup(el.ownerDocument, el);
      const checked = radios.find(
        (radio) => radio instanceof HTMLInputElement && radio.checked || radio.getAttribute("aria-checked") === "true"
      );
      return checked ? radioLabel(checked) : "";
    }
    if (kind === "checkbox" && el instanceof HTMLInputElement) {
      return el.checked ? el.value || "yes" : "";
    }
    if (kind === "select" || kind === "multiselect") {
      return selectedValue(el);
    }
    if (kind === "date") {
      return readMonthYear(el);
    }
    if (kind === "custom-dropdown" || kind === "searchable-dropdown" || kind === "hierarchical-dropdown") {
      const promptValue = workdayPromptSelection(el);
      if (promptValue) {
        return promptValue;
      }
      if (el instanceof HTMLInputElement && el.dataset.selected) {
        return el.dataset.selected;
      }
      const current = selectedValue(el);
      return PLACEHOLDER.test(current) ? "" : current;
    }
    return selectedValue(el);
  }

  // src/automation/userControl.ts
  var editedFields = /* @__PURE__ */ new Set();
  var sessionCorrections = /* @__PURE__ */ new Map();
  var installed = false;
  var automationBusy = false;
  function fieldKey(el) {
    return el.getAttribute("id") || el.getAttribute("name") || el.getAttribute("data-automation-id") || "";
  }
  function setAutomationBusy(busy) {
    automationBusy = busy;
  }
  function isAutomationBusy() {
    return automationBusy;
  }
  function markFieldEdited(el) {
    const key = fieldKey(el);
    if (key) {
      editedFields.add(key);
    }
    const input = el;
    const value = (input.value || el.textContent || "").trim();
    const question = el.getAttribute("aria-label") || el.closest("label")?.textContent || el.ownerDocument.querySelector(`label[for="${key}"]`)?.textContent || key;
    sessionCorrections.set(key || question, {
      fieldId: key,
      question: (question || "").replace(/\s+/g, " ").trim(),
      value,
      sectionContext: el.closest('[data-automation-id*="workExperience"], [data-automation-id*="education"], section')?.textContent?.slice(0, 120) || ""
    });
  }
  function listSessionCorrections() {
    return Array.from(sessionCorrections.values()).filter((item) => item.value);
  }
  function wasManuallyEdited(fieldId, el) {
    if (editedFields.has(fieldId)) {
      return true;
    }
    if (el) {
      const key = fieldKey(el);
      return Boolean(key && editedFields.has(key));
    }
    return false;
  }
  function isUserEditing(el) {
    if (!el || typeof document === "undefined") {
      return false;
    }
    const active = document.activeElement;
    return Boolean(active && (active === el || el.contains(active)));
  }
  function installUserControlGuards(doc = document) {
    if (installed) {
      return;
    }
    installed = true;
    const onUserEdit = (event) => {
      if (!event.isTrusted || automationBusy) {
        return;
      }
      const target = event.target;
      if (!(target instanceof Element)) {
        return;
      }
      const input = target;
      const value = (input.value || target.textContent || "").trim();
      if (!value || /^(select|select one|search|0 items selected)$/i.test(value)) {
        return;
      }
      markFieldEdited(target);
    };
    doc.addEventListener("input", onUserEdit, true);
    doc.addEventListener("change", onUserEdit, true);
  }

  // src/scanner/formScanner.ts
  var SKIP_INPUT_TYPES = /* @__PURE__ */ new Set(["hidden", "submit", "button", "reset", "image", "password"]);
  function visible2(el) {
    let current = el;
    while (current) {
      const html = current;
      if (html.hidden || current.getAttribute("aria-hidden") === "true") {
        return false;
      }
      const style = html.style;
      if (style && (style.display === "none" || style.visibility === "hidden")) {
        return false;
      }
      if (typeof window !== "undefined" && typeof window.getComputedStyle === "function") {
        const computed = window.getComputedStyle(html);
        if (computed.display === "none" || computed.visibility === "hidden") {
          return false;
        }
      }
      current = current.parentElement;
    }
    return true;
  }
  function textOf2(el) {
    return (el?.textContent ?? "").replace(/\s+/g, " ").trim();
  }
  function cssEscape2(value) {
    if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
      return CSS.escape(value);
    }
    return value.replace(/["\\]/g, "\\$&");
  }
  function labelledBy(doc, el) {
    const labelled = el.getAttribute("aria-labelledby");
    if (!labelled) {
      return "";
    }
    return labelled.split(/\s+/).map((id) => textOf2(doc.getElementById(id))).filter(Boolean).join(" ");
  }
  function findRadioGroupContainer(doc, el) {
    const explicit = el.closest('fieldset, [role="radiogroup"], [data-automation-id*="radio"]');
    if (explicit) {
      return explicit;
    }
    let current = el.parentElement;
    while (current && current !== doc.body) {
      if (current.querySelectorAll('input[type="radio"], [role="radio"]').length >= 2) {
        return current;
      }
      current = current.parentElement;
    }
    return el.closest("section, div");
  }
  function radioGroupQuestion(doc, el) {
    const group = findRadioGroupContainer(doc, el);
    if (group) {
      const labelled = group.getAttribute("aria-labelledby");
      if (labelled) {
        const text = labelled.split(/\s+/).map((id) => textOf2(doc.getElementById(id))).filter(Boolean).join(" ");
        if (text) {
          return text;
        }
      }
      const aria = group.getAttribute("aria-label");
      if (aria?.trim()) {
        return aria.trim();
      }
      const legend = group.querySelector('legend, [data-automation-id="formLabel"], .question, h2, h3, h4');
      if (textOf2(legend) && !/^(yes|no)$/i.test(textOf2(legend))) {
        return textOf2(legend);
      }
      const labels = Array.from(group.querySelectorAll("label")).map((label) => textOf2(label));
      const question = labels.find((text) => text && !/^(yes|no)$/i.test(text) && text.length > 3);
      if (question) {
        return question;
      }
    }
    const name = el.getAttribute("name") || "";
    return name.replace(/[_-]+/g, " ").trim();
  }
  function precedingLabel(el) {
    let node = el.previousElementSibling;
    while (node) {
      const tag = node.tagName.toLowerCase();
      if (tag === "label" || node.getAttribute("data-automation-id") === "formLabel") {
        const text = textOf2(node);
        if (text) {
          return text;
        }
      }
      if (["input", "textarea", "select", "button"].includes(tag)) {
        break;
      }
      node = node.previousElementSibling;
    }
    return "";
  }
  function uniqueSelector(el) {
    const doc = el.ownerDocument;
    const idAttr = el.getAttribute("id");
    if (idAttr) {
      const selector = `#${cssEscape2(idAttr)}`;
      try {
        if (doc.querySelectorAll(selector).length === 1) {
          return selector;
        }
      } catch {
      }
    }
    const automationId = el.getAttribute("data-automation-id");
    if (automationId) {
      const selector = `[data-automation-id="${cssEscape2(automationId)}"]`;
      try {
        if (doc.querySelectorAll(selector).length === 1) {
          return selector;
        }
      } catch {
      }
    }
    const name = el.getAttribute("name");
    if (name) {
      const selector = `${el.tagName.toLowerCase()}[name="${cssEscape2(name)}"]`;
      try {
        if (doc.querySelectorAll(selector).length === 1) {
          return selector;
        }
      } catch {
      }
    }
    if (el.classList.length > 0) {
      const selector = `${el.tagName.toLowerCase()}.${Array.from(el.classList).map((value) => cssEscape2(value)).join(".")}`;
      try {
        if (doc.querySelectorAll(selector).length === 1) {
          return selector;
        }
      } catch {
      }
    }
    const parts = [];
    let node = el;
    while (node && node !== doc.documentElement) {
      const parent = node.parentElement;
      if (!parent) {
        break;
      }
      const tag = node.tagName.toLowerCase();
      const siblings = Array.from(parent.children).filter((child) => child.tagName === node.tagName);
      const index = siblings.indexOf(node) + 1;
      parts.unshift(`${tag}:nth-of-type(${index})`);
      if (parent.id) {
        parts.unshift(`#${cssEscape2(parent.id)}`);
        break;
      }
      node = parent;
    }
    return parts.join(" > ");
  }
  function workdayFieldLabel(el) {
    const formField = el.closest('[data-automation-id^="formField-"]') || el.closest("[data-fkit-id]") || el.closest('[data-automation-id="previousWorker"]');
    if (!formField) {
      return "";
    }
    const labels = Array.from(
      formField.querySelectorAll('[data-automation-id="formLabel"], label, legend, [id$="-label"]')
    );
    const text = labels.map((label) => textOf2(label)).find((value) => value && !/^(yes|no)$/i.test(value));
    return text || "";
  }
  function questionTextFor(doc, el) {
    const workdayLabel = workdayFieldLabel(el);
    const type = (el.type || "").toLowerCase();
    if (type === "radio" || el.getAttribute("role") === "radio") {
      const groupQuestion = radioGroupQuestion(doc, el);
      if (groupQuestion && groupQuestion.length >= (workdayLabel.length || 0)) {
        return groupQuestion;
      }
      if (workdayLabel) {
        return workdayLabel;
      }
      if (groupQuestion) {
        return groupQuestion;
      }
    }
    if (workdayLabel) {
      return workdayLabel;
    }
    const aria = el.getAttribute("aria-label");
    if (aria?.trim()) {
      return aria.trim();
    }
    const by = labelledBy(doc, el);
    if (by) {
      return by;
    }
    const id = el.getAttribute("id");
    if (id) {
      const label = doc.querySelector(`label[for="${cssEscape2(id)}"]`);
      if (textOf2(label)) {
        return textOf2(label);
      }
    }
    const wrapping = el.closest("label");
    if (wrapping && textOf2(wrapping) && type !== "radio") {
      return textOf2(wrapping);
    }
    const previous = precedingLabel(el);
    if (previous) {
      return previous;
    }
    const placeholder = el.getAttribute("placeholder");
    if (placeholder?.trim()) {
      return placeholder.trim();
    }
    const name = el.getAttribute("name") || el.getAttribute("id") || "";
    const nearby = el.closest("div,fieldset,li,section,p");
    if (nearby) {
      const labels = Array.from(nearby.querySelectorAll("legend, label, .label, [data-label]")).filter((label) => textOf2(label));
      if (labels.length === 1) {
        return textOf2(labels[0]);
      }
    }
    return name.replace(/[_-]+/g, " ").trim();
  }
  function numberedRecordContainer(el) {
    const attributed = el.closest(
      '[data-automation-id^="workExperience-"], [data-automation-id^="education-"], [data-automation-id*="workExperience-"], [data-automation-id*="education-"], [data-record="employment"], [data-record="education"], [data-record="website"], .experience-entry, .education-entry, .website-entry'
    );
    if (attributed && visible2(attributed) && !/Section$/i.test(attributed.getAttribute("data-automation-id") || "")) {
      return attributed;
    }
    const page = el.closest('.page, [data-step], [data-automation-id="myExperiencePage"], [data-automation-id="myInformationPage"]');
    let node = el.parentElement;
    while (node) {
      if (page && !page.contains(node) && node !== page) {
        break;
      }
      const headings = Array.from(node.querySelectorAll("h3,h4,legend")).filter(visible2).map((heading) => textOf2(heading));
      const numbered = headings.filter((heading) => /^(work experience|education)\s*\d+/i.test(heading));
      if (numbered.length === 1 && node.querySelector("input, textarea, select")) {
        return node;
      }
      if (page && node === page) {
        break;
      }
      node = node.parentElement;
    }
    const website = el.closest('[data-automation-id*="website"], [data-section="websites"]');
    return website && visible2(website) ? website : null;
  }
  function sectionContextFor(el) {
    const record = numberedRecordContainer(el);
    if (record) {
      const heading2 = record.querySelector("h1,h2,h3,h4,legend,[data-section-title]");
      const company = record.querySelector('input[id*="company" i], input[name*="company" i], input.company, [data-automation-id="company"]')?.value || "";
      const title = record.querySelector('input[id*="title" i], input[name*="title" i], input[id*="jobTitle" i], input.title, [data-automation-id="jobTitle"]')?.value || "";
      const school = record.querySelector('input[id*="school" i], input[name*="school" i], input[id*="institution" i], input.school, [data-automation-id="school"]')?.value || "";
      return [textOf2(heading2), company, title, school, record.getAttribute("data-automation-id") || ""].filter(Boolean).join(" | ").slice(0, 180);
    }
    const section = el.closest("section, fieldset, [data-section], form, article");
    if (!section) {
      return "";
    }
    const heading = section.querySelector("h1,h2,h3,h4,legend,[data-section-title]");
    return textOf2(heading).slice(0, 120);
  }
  function fieldTypeOf(el) {
    const kind = detectControlKind(el);
    if (kind === "select") return "select";
    if (kind === "multiselect") return "multiselect";
    if (kind === "custom-dropdown" || kind === "searchable-dropdown" || kind === "hierarchical-dropdown") {
      return "dropdown";
    }
    if (kind === "radio") return "radio";
    if (kind === "checkbox") return "checkbox";
    if (kind === "date") return (el.type || "date") === "month" ? "month" : "date";
    if (kind === "file") return "file";
    const tag = el.tagName.toLowerCase();
    if (tag === "textarea") {
      return "textarea";
    }
    if (el.isContentEditable) {
      return "contenteditable";
    }
    const type = (el.type || "text").toLowerCase();
    if (type === "email") return "email";
    if (type === "tel") return "tel";
    if (type === "number") return "number";
    if (tag === "input" || tag === "textarea") return "text";
    return "unknown";
  }
  function optionsFor(doc, el, type) {
    if (type === "select" || type === "multiselect") {
      return Array.from(el.options).map((opt) => opt.text.trim()).filter((text) => text && !/^select/i.test(text));
    }
    if (type === "radio") {
      const name = el.getAttribute("name");
      const radios = name ? Array.from(doc.querySelectorAll(`input[type="radio"][name="${cssEscape2(name)}"]`)) : Array.from(findRadioGroupContainer(doc, el)?.querySelectorAll('input[type="radio"], [role="radio"]') || []);
      return radios.map((radio) => {
        const option = (radio.closest("label")?.textContent || radio.getAttribute("aria-label") || radio.value || "").replace(/\s+/g, " ").trim();
        return option;
      }).filter(Boolean);
    }
    const listId = el.getAttribute("aria-controls") || el.getAttribute("list");
    if (listId) {
      const list = doc.getElementById(listId);
      if (list) {
        return Array.from(list.querySelectorAll('[role="option"], option, li')).map((opt) => textOf2(opt)).filter(Boolean);
      }
    }
    return [];
  }
  function currentValue(el, type) {
    if (type === "checkbox" || type === "radio" || type === "select" || type === "multiselect" || type === "dropdown") {
      return readControlValue(el);
    }
    if (type === "contenteditable") {
      return textOf2(el);
    }
    if (type === "month" || type === "date") {
      return readControlValue(el);
    }
    return (el.value || "").trim();
  }
  function requiredOf(el) {
    const question = questionTextFor(el.ownerDocument, el);
    const formField = el.closest('[data-automation-id^="formField-"]');
    const formLabel = textOf2(formField?.querySelector('[data-automation-id="formLabel"], label, legend'));
    const optionalAttachment = /additional attachment|optional attachment|cover letter/i.test(`${question} ${formLabel} ${el.closest("[data-section], section, div")?.textContent?.slice(0, 80) || ""}`);
    if (optionalAttachment && !el.hasAttribute("required") && el.getAttribute("aria-required") !== "true") {
      return false;
    }
    if (el.type === "file" && /resume|cv|curriculum/i.test(`${question} ${formLabel}`)) {
      return true;
    }
    return el.hasAttribute("required") || el.getAttribute("aria-required") === "true" || /\*/.test(question) || /\*/.test(formLabel) || Boolean(formField?.querySelector('[aria-required="true"], .required, abbr[title*="required" i]'));
  }
  function emailLooksInvalid(question, value) {
    if (!/e-?mail/i.test(question) || !value.trim()) {
      return false;
    }
    return !/^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i.test(value.trim());
  }
  function collectDocuments(doc) {
    const documents = [doc];
    for (const frame of Array.from(doc.querySelectorAll("iframe"))) {
      try {
        const child = frame.contentDocument;
        if (child && visible2(frame)) {
          documents.push(...collectDocuments(child));
        }
      } catch {
      }
    }
    return documents;
  }
  function collectRoots(doc) {
    const roots = [];
    for (const current of collectDocuments(doc)) {
      roots.push(current);
      for (const node of Array.from(current.querySelectorAll("*"))) {
        if (node.shadowRoot) {
          roots.push(node.shadowRoot);
        }
      }
    }
    return roots;
  }
  function queryAll(root, selector) {
    return Array.from(root.querySelectorAll(selector));
  }
  function scanDocument(doc) {
    const fields = [];
    const seen = /* @__PURE__ */ new Set();
    const roots = collectRoots(doc);
    for (const root of roots) {
      const candidates2 = [
        ...queryAll(root, "input, textarea, select"),
        ...queryAll(
          root,
          '[role="combobox"], [role="listbox"], [role="radio"], [contenteditable="true"], button[aria-haspopup], [aria-haspopup="listbox"], [data-uxi-widget-type="selectinput"], button[data-automation-id="phone-device-type"], button[data-automation-id="phoneType"], [data-automation-id^="formField-"] button, [data-automation-id="multiselectInputContainer"] input, input[id*="source--"]'
        )
      ];
      for (const el of candidates2) {
        if (seen.has(el)) {
          continue;
        }
        seen.add(el);
        const type = fieldTypeOf(el);
        const role = (el.getAttribute("role") || "").toLowerCase();
        if (role === "listbox" || role === "option" || role === "tree") {
          continue;
        }
        if (el.tagName.toLowerCase() === "button") {
          const kind = detectControlKind(el);
          if (kind !== "custom-dropdown" && kind !== "hierarchical-dropdown" && kind !== "searchable-dropdown") {
            continue;
          }
        }
        if (el.tagName.toLowerCase() === "input" && SKIP_INPUT_TYPES.has((el.type || "").toLowerCase())) {
          continue;
        }
        const automationId = (el.getAttribute("data-automation-id") || "").toLowerCase();
        if (automationId.includes("datesectionyear")) {
          continue;
        }
        const owner = el.ownerDocument || doc;
        const question = questionTextFor(owner, el);
        const idAttr = el.getAttribute("id");
        const id = idAttr || el.getAttribute("name") || el.getAttribute("data-automation-id") || `field_${fields.length + 1}`;
        fields.push({
          field_id: id,
          question_text: question || id,
          field_type: type,
          available_options: optionsFor(owner, el, type),
          required: requiredOf(el),
          current_value: currentValue(el, type),
          section_context: sectionContextFor(el),
          visibility: visible2(el),
          enabled: !el.disabled && el.getAttribute("aria-disabled") !== "true",
          validation_status: el.getAttribute("aria-invalid") === "true" || Boolean(el.closest('[data-automation-id*="error"], .error, .field-error')) || emailLooksInvalid(question || id, currentValue(el, type)) ? "invalid" : "unknown",
          selector: type === "radio" ? idAttr ? uniqueSelector(el) : "" : uniqueSelector(el),
          manual_edit: wasManuallyEdited(id, el)
        });
      }
    }
    const radioNames = /* @__PURE__ */ new Set();
    return fields.filter((field) => {
      if (field.field_type !== "radio") {
        return field.visibility && field.enabled;
      }
      const key = `${field.field_id}:${field.question_text}:${field.section_context}`;
      const groupKey = field.question_text + field.section_context;
      if (radioNames.has(groupKey) || radioNames.has(key)) {
        return false;
      }
      radioNames.add(groupKey);
      return field.visibility && field.enabled;
    });
  }
  function titleCaseEmployer(value) {
    return value.split(/[\s_-]+/).filter(Boolean).map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase()).join(" ");
  }
  function employerFromWorkdayHost(hostname) {
    const host = hostname.toLowerCase();
    const tenant = host.match(/^([a-z0-9-]+)\.wd\d+\.myworkdayjobs\.com$/)?.[1] || host.match(/^([a-z0-9-]+)\.myworkdayjobs\.com$/)?.[1] || "";
    if (!tenant || /^(www|wd\d+)$/.test(tenant)) {
      return "";
    }
    return titleCaseEmployer(tenant);
  }
  function employerFromMetadata(doc) {
    const meta = doc.querySelector('meta[property="og:site_name"]')?.getAttribute("content") || doc.querySelector('meta[name="application-name"]')?.getAttribute("content") || doc.querySelector('meta[name="author"]')?.getAttribute("content") || "";
    return meta.replace(/\s+/g, " ").trim();
  }
  function extractJobText(doc, url = "") {
    const title = textOf2(doc.querySelector("h1")) || textOf2(doc.querySelector("[data-job-title]")) || doc.title;
    const pageUrl = url || doc.location?.href || "";
    let hostname = "";
    try {
      hostname = pageUrl ? new URL(pageUrl).hostname : "";
    } catch {
      hostname = "";
    }
    const company = textOf2(doc.querySelector("[data-company]")) || textOf2(doc.querySelector(".company")) || textOf2(doc.querySelector('[data-automation-id="company"], [data-automation-id="jobPostingCompany"], [data-automation-id="companyName"]')) || employerFromMetadata(doc) || textOf2(doc.querySelector('img[alt*="logo" i], img[alt*="careers" i]'))?.replace(/\s+(logo|careers).*$/i, "").trim() || employerFromWorkdayHost(hostname) || "";
    const description = textOf2(doc.querySelector("[data-job-description], #job-description, .job-description, article")) || textOf2(doc.body).slice(0, 8e3);
    const location2 = textOf2(doc.querySelector('[data-job-location], [data-automation-id="jobLocation"], [data-automation-id="locations"]')) || (textOf2(doc.body).match(/\blocations?\s*[:\-]\s*([^\n|]{3,80})/i)?.[1] || "").trim();
    return { company, title, text: description, location: location2 };
  }
  function detectCaptchaOrMfa(doc) {
    const text = textOf2(doc.body).toLowerCase();
    if (doc.querySelector('iframe[src*="recaptcha"], iframe[src*="hcaptcha"], .g-recaptcha, #captcha')) {
      return "CAPTCHA challenge detected.";
    }
    if (/\bcaptcha\b/.test(text) && doc.querySelector('input[name*="captcha" i]')) {
      return "CAPTCHA challenge detected.";
    }
    if (/\b(mfa|multi-factor|one-time password|verification code)\b/.test(text) && doc.querySelector('input[autocomplete="one-time-code"], input[name*="otp" i]')) {
      return "MFA challenge detected.";
    }
    return null;
  }
  function detectLoginWall(doc) {
    const password = doc.querySelector('input[type="password"]');
    const loginText = /sign in|log in|login/i.test(textOf2(doc.body).slice(0, 1500));
    return Boolean(password && loginText);
  }

  // src/automation/stageDetection.ts
  var STAGE_LABELS = {
    resume_upload: "Autofill with Resume",
    my_information: "My Information",
    my_experience: "My Experience",
    application_questions: "Application Questions",
    voluntary_disclosures: "Voluntary Disclosures",
    review: "Review"
  };
  var PAGE_CONTAINERS = [
    { kind: "my_information", selector: '[data-automation-id="contactInformationPage"], [data-automation-id="myInformationPage"], [data-step="info"]' },
    { kind: "my_experience", selector: '[data-automation-id="myExperiencePage"], [data-step="experience"]' },
    { kind: "application_questions", selector: '[data-automation-id="applicationQuestionsPage"], [data-step="questions"]' },
    {
      kind: "voluntary_disclosures",
      selector: '[data-automation-id="voluntaryDisclosuresPage"], [data-automation-id="selfIdentificationPage"], [data-step="voluntary"]'
    },
    { kind: "review", selector: '[data-automation-id="reviewPage"], [data-automation-id="reviewJobApplicationPage"], [data-step="review"], [data-review-audit]' },
    { kind: "resume_upload", selector: '[data-step="upload"]' }
  ];
  function textOf3(el) {
    return (el?.textContent || "").replace(/\s+/g, " ").trim();
  }
  function visible3(el) {
    let current = el;
    while (current) {
      const html = current;
      if (html.hidden || current.getAttribute("aria-hidden") === "true") {
        return false;
      }
      const style = typeof window !== "undefined" ? window.getComputedStyle(html) : null;
      if (style && (style.display === "none" || style.visibility === "hidden")) {
        return false;
      }
      current = current.parentElement;
    }
    return true;
  }
  function searchableDocuments(doc) {
    const documents = [doc];
    for (const frame of Array.from(doc.querySelectorAll("iframe"))) {
      try {
        const child = frame.contentDocument;
        if (child) {
          documents.push(...searchableDocuments(child));
        }
      } catch {
      }
    }
    return documents;
  }
  function inProgressBar(el) {
    return Boolean(el.closest('nav, [data-automation-id="progressBar"], [aria-label*="progress" i], [data-jump]'));
  }
  function stageHits(text) {
    const value = text.toLowerCase();
    return [
      /autofill with resume|upload (your )?(resume|cv)/.test(value),
      /my information|contact information/.test(value),
      /my experience/.test(value),
      /application questions/.test(value),
      /voluntary disclosure/.test(value),
      /\breview\b/.test(value)
    ].filter(Boolean).length;
  }
  function classifyStageLabel(text) {
    const value = text.replace(/\s+/g, " ").trim();
    if (!value || value.length > 80 || stageHits(value) !== 1) {
      return null;
    }
    const lower = value.toLowerCase();
    if (/autofill with resume|upload (your )?(resume|cv)/.test(lower)) {
      return "resume_upload";
    }
    if (/my information|contact information/.test(lower)) {
      return "my_information";
    }
    if (/my experience/.test(lower)) {
      return "my_experience";
    }
    if (/application questions/.test(lower)) {
      return "application_questions";
    }
    if (/voluntary disclosure/.test(lower)) {
      return "voluntary_disclosures";
    }
    if (/^review( your application)?$/.test(lower) || /^review$/.test(lower)) {
      return "review";
    }
    return null;
  }
  function visibleNext(doc) {
    return searchableDocuments(doc).some(
      (current) => Array.from(current.querySelectorAll('button, input[type="submit"], input[type="button"], [role="button"]')).some((button) => {
        if (!visible3(button) || inProgressBar(button)) {
          return false;
        }
        const html = button;
        if (html.disabled || button.getAttribute("aria-disabled") === "true") {
          return false;
        }
        const text = textOf3(button) || button.getAttribute("aria-label") || "";
        const automation = `${button.getAttribute("data-automation-id") || ""} ${button.id || ""}`.toLowerCase();
        return /^(next|continue|save and continue|save & continue|proceed)$/i.test(text) || /pagefooternextbutton|bottom-navigation-next-button|nextbutton/.test(automation);
      })
    );
  }
  function visibleSubmit(doc) {
    return searchableDocuments(doc).some(
      (current) => Array.from(current.querySelectorAll('button, input[type="submit"], input[type="button"], [role="button"]')).some((button) => {
        if (!visible3(button) || inProgressBar(button)) {
          return false;
        }
        const text = textOf3(button) || button.getAttribute("aria-label") || "";
        return /submit application|final submit|^submit$|complete application/i.test(text);
      })
    );
  }
  function editableFormVisible(doc) {
    return searchableDocuments(doc).some(
      (current) => Array.from(
        current.querySelectorAll(
          'input:not([type="hidden"]):not([type="file"]):not([type="submit"]):not([type="button"]), select, textarea, [role="combobox"], [data-automation-id="multiselectInputContainer"], [data-automation-id="phone-device-type"], [data-uxi-widget-type="selectinput"]'
        )
      ).some((el) => visible3(el) && !inProgressBar(el))
    );
  }
  function visibleContainerKind(doc) {
    for (const current of searchableDocuments(doc)) {
      for (const item of PAGE_CONTAINERS) {
        const node = Array.from(current.querySelectorAll(item.selector)).find((el) => visible3(el));
        if (node) {
          return { kind: item.kind, evidence: `visible container ${item.selector}` };
        }
      }
    }
    return null;
  }
  function visibleHeadingKind(doc) {
    for (const current of searchableDocuments(doc)) {
      const headings = Array.from(
        current.querySelectorAll('[data-automation-id="pageHeaderTitleText"], h1, h2, h3')
      ).filter((el) => visible3(el) && !inProgressBar(el));
      for (const heading of headings) {
        const label = textOf3(heading);
        const kind = classifyStageLabel(label);
        if (kind) {
          return { kind, label, evidence: `visible heading "${label}"` };
        }
      }
    }
    return null;
  }
  function activeProgressKind(doc) {
    for (const current of searchableDocuments(doc)) {
      const candidates2 = Array.from(
        current.querySelectorAll(
          '[data-automation-id="progressBarActiveStep"], [aria-current="step"], [aria-current="true"], [aria-current="page"]'
        )
      ).filter((el) => visible3(el));
      for (const node of candidates2) {
        const label = textOf3(node);
        const kind = classifyStageLabel(label);
        if (kind) {
          return { kind, label, evidence: `active progress step "${label}"` };
        }
      }
    }
    return null;
  }
  function earlierEditableStage(kind) {
    return kind === "my_information" || kind === "my_experience" || kind === "application_questions" || kind === "voluntary_disclosures";
  }
  function detectActiveStage(doc) {
    const evidence = [];
    const hasNext = visibleNext(doc);
    const hasSubmit = visibleSubmit(doc);
    const editableForm = editableFormVisible(doc);
    const container = visibleContainerKind(doc);
    const heading = visibleHeadingKind(doc);
    const progress = activeProgressKind(doc);
    if (container) {
      evidence.push(container.evidence);
    }
    if (heading) {
      evidence.push(heading.evidence);
    }
    if (progress) {
      evidence.push(progress.evidence);
    }
    if (editableForm) {
      evidence.push("visible editable controls");
    }
    if (hasNext) {
      evidence.push("visible Next control");
    }
    if (hasSubmit) {
      evidence.push("visible Submit control");
    }
    let kind = "unknown";
    if (container && earlierEditableStage(container.kind)) {
      kind = container.kind;
    } else if (heading && earlierEditableStage(heading.kind)) {
      kind = heading.kind;
    } else if (container?.kind === "resume_upload" || heading?.kind === "resume_upload") {
      kind = "resume_upload";
    } else if ((container?.kind === "review" || heading?.kind === "review" || progress?.kind === "review") && hasSubmit && !(editableForm && hasNext)) {
      kind = "review";
      evidence.push("positive Review evidence");
    } else if (progress && progress.kind !== "review") {
      kind = progress.kind;
    } else if (heading && heading.kind !== "review") {
      kind = heading.kind;
    } else if (container && container.kind !== "review") {
      kind = container.kind;
    } else if (editableForm && hasNext) {
      kind = heading?.kind && heading.kind !== "review" ? heading.kind : "unknown";
      evidence.push("editable form with Next is not Review");
    }
    if (kind === "review" && editableForm && hasNext) {
      kind = heading?.kind && heading.kind !== "review" ? heading.kind : container?.kind && container.kind !== "review" ? container.kind : "unknown";
      evidence.push("visible editable form with Next overrides Review");
    }
    const reviewActive = kind === "review" && hasSubmit && !(editableForm && hasNext);
    return {
      kind,
      label: kind === "unknown" ? heading?.label || progress?.label || "" : STAGE_LABELS[kind],
      evidence,
      editableForm,
      hasNext,
      hasSubmit,
      reviewActive
    };
  }
  function isFinalReviewPage(doc) {
    return detectActiveStage(doc).reviewActive;
  }

  // src/automation/formDetector.ts
  var APPLICATION_HINTS = /my information|my experience|personal (details|information)|contact information|application questions|work experience|voluntary disclosure|review( your)? application|^review$|job application|candidate home/i;
  var FORM_FIELD_HINTS = /first name|last name|legal name|email|phone|city|how did you hear|previously worked|authorized to work|years of experience|company|job title|degree|school|university|field of study|role description|location/i;
  var LATER_APPLICATION_PAGE = /my information|my experience|application questions|voluntary disclosure|review( your)? application|^review$/i;
  var RESUME_UPLOAD_HINTS = /upload (your )?(resume|cv)|resume\/cv|attach (your )?(resume|cv)|drop (your )?(resume|cv|files)|select files|choose file/i;
  var APPLICATION_CHOICE_HINTS = /start your application|apply manually|use my last application|autofill with resume/i;
  var RESUME_UPLOAD_IN_PROGRESS_HINTS = /uploading (your )?(resume|cv|file)|upload in progress|sending (your )?(resume|cv)|please wait.{0,24}upload/i;
  var RESUME_UPLOAD_SUCCESS_HINTS = /successfully uploaded!?|upload(ed)? successfully|upload complete|resume uploaded|cv uploaded|file uploaded successfully/i;
  var RESUME_PROCESSING_HINTS = /processing (your )?(resume|cv)|parsing (your )?(resume|cv)|extracting (resume|cv)|please wait.{0,40}(resume|cv|process)|(resume|cv).{0,24}(processing|parsing)/i;
  var UPLOADED_FILE_NAME = /\b[\w.-]+\.(pdf|docx?|rtf|txt)\b/i;
  var PLACEHOLDER_VALUES = /^(select|select\.\.\.|select one|choose|choose\.\.\.|search|type to search|--|-|n\/a|0 items selected)$/i;
  function visible4(el) {
    let current = el;
    while (current) {
      const html = current;
      if (html.hidden || current.getAttribute("aria-hidden") === "true") {
        return false;
      }
      const style = typeof window !== "undefined" ? window.getComputedStyle(html) : null;
      if (style && (style.display === "none" || style.visibility === "hidden")) {
        return false;
      }
      current = current.parentElement;
    }
    return true;
  }
  function visibleHeading(doc) {
    const detected = detectActiveStage(doc);
    if (detected.kind !== "unknown" && detected.label) {
      return detected.label.slice(0, 120);
    }
    const headings = Array.from(doc.querySelectorAll('[data-automation-id="pageHeaderTitleText"], h2,h3,h1'));
    const visibleHeadings = headings.filter(visible4).filter((heading) => !heading.closest('nav, [data-automation-id="progressBar"], [aria-label*="progress" i]')).map((heading) => (heading.textContent || "").replace(/\s+/g, " ").trim()).filter(Boolean);
    const stageHeading = visibleHeadings.find(
      (text) => APPLICATION_HINTS.test(text) || RESUME_UPLOAD_HINTS.test(text) || RESUME_PROCESSING_HINTS.test(text) || RESUME_UPLOAD_SUCCESS_HINTS.test(text)
    );
    return (stageHeading || visibleHeadings[0] || "").slice(0, 120);
  }
  function visibleBodyText(doc) {
    const inner = doc.body?.innerText;
    if (typeof inner === "string" && inner.trim()) {
      return inner;
    }
    const parts = [];
    const walker = doc.createTreeWalker(doc.body || doc.documentElement, NodeFilter.SHOW_ELEMENT);
    let current = walker.currentNode;
    while (current) {
      if (visible4(current) && current.childElementCount === 0) {
        const text = (current.textContent || "").replace(/\s+/g, " ").trim();
        if (text) {
          parts.push(text);
        }
      }
      current = walker.nextNode();
    }
    return parts.join(" ");
  }
  function pageText(doc) {
    return `${visibleHeading(doc)} ${visibleBodyText(doc).slice(0, 6e3)}`;
  }
  function isLaterApplicationPage(heading, text) {
    return LATER_APPLICATION_PAGE.test(heading) || LATER_APPLICATION_PAGE.test(text.slice(0, 240));
  }
  function visibleButtons(doc) {
    return Array.from(doc.querySelectorAll('button, [role="button"], a[role="button"]')).filter(visible4);
  }
  function buttonLabel(el) {
    return (el.innerText || el.textContent || el.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim();
  }
  function isApplicationChoiceModal(doc) {
    const labels = visibleButtons(doc).map(buttonLabel);
    const hasAutofill = labels.some((label) => /^autofill with resume$/i.test(label));
    const hasManual = labels.some((label) => /apply manually|apply manually/i.test(label));
    const hasLast = labels.some((label) => /use my last application/i.test(label));
    const hasFile = Array.from(doc.querySelectorAll('input[type="file"]')).some(visible4);
    const hasDropzone = Array.from(
      doc.querySelectorAll('[data-automation-id*="file-upload"], [data-automation-id*="dropzone"], [data-automation-id*="resumeUpload"]')
    ).some(visible4);
    return hasAutofill && (hasManual || hasLast) && !hasFile && !hasDropzone || APPLICATION_CHOICE_HINTS.test(visibleHeading(doc)) && hasAutofill && !hasFile && !hasDropzone;
  }
  function hasActualUploadControls(doc) {
    const fileInputs = Array.from(doc.querySelectorAll('input[type="file"]'));
    if (fileInputs.some((input) => {
      const section = input.closest('[data-step="upload"], [data-automation-id="applyFlow"], [data-automation-id*="file-upload"], section, label, div');
      const context = `${input.getAttribute("aria-label") || ""} ${input.getAttribute("name") || ""} ${input.id || ""} ${section?.textContent || ""}`;
      return /resume|cv|curriculum|upload/i.test(context) && (visible4(input) || Boolean(section && visible4(section)));
    })) {
      return true;
    }
    return Array.from(
      doc.querySelectorAll(
        '[data-automation-id*="file-upload"], [data-automation-id*="resumeUpload"], [data-automation-id*="dropzone"], [aria-label*="upload resume" i], [aria-label*="upload cv" i]'
      )
    ).some(visible4);
  }
  function hasResumeUploadSignals(doc, text, heading = "") {
    if (isApplicationChoiceModal(doc)) {
      return false;
    }
    if (isLaterApplicationPage(heading, text) && hasUploadedFileEvidence(doc, text)) {
      return false;
    }
    if (requiredResumeMissing(doc)) {
      return true;
    }
    if (isLaterApplicationPage(heading, text) && !/upload (your )?(resume|cv)/i.test(heading)) {
      return false;
    }
    if (!hasActualUploadControls(doc)) {
      return false;
    }
    if (RESUME_UPLOAD_HINTS.test(text) || /upload (your )?(resume|cv)|autofill with resume/i.test(heading)) {
      return true;
    }
    return hasActualUploadControls(doc);
  }
  function nextButtonEnabled(doc) {
    const buttons = Array.from(doc.querySelectorAll('button, input[type="submit"], input[type="button"], [role="button"]'));
    return buttons.some((button) => {
      if (!visible4(button)) {
        return false;
      }
      const html = button;
      if (html.disabled || button.getAttribute("aria-disabled") === "true") {
        return false;
      }
      const text = (html.innerText || button.textContent || button.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim();
      const automation = `${button.getAttribute("data-automation-id") || ""} ${button.id || ""}`.toLowerCase();
      return /^(next|continue|save and continue|save & continue|proceed)$/i.test(text) || /pagefooternextbutton|bottom-navigation-next-button|nextbutton/.test(automation);
    });
  }
  function optionalAttachmentContext(el) {
    const context = `${el.getAttribute("aria-label") || ""} ${el.getAttribute("name") || ""} ${el.id || ""} ${el.closest('[data-section], section, [data-automation-id^="formField-"], div')?.textContent?.slice(0, 120) || ""}`;
    return /additional attachment|optional attachment|cover letter/i.test(context);
  }
  function hasUploadedFileEvidence(doc, text = "") {
    const page = text || pageText(doc);
    const fileInputs = Array.from(doc.querySelectorAll('input[type="file"]'));
    if (fileInputs.some((input) => !optionalAttachmentContext(input) && (input.files?.length || 0) > 0)) {
      return true;
    }
    const uploadedNodes = Array.from(
      doc.querySelectorAll(
        '[data-automation-id*="file-upload-item"], [data-automation-id*="uploadedFile"], .uploaded-file, .file-name, [data-automation-id*="resume"] [data-automation-id*="attachment"]'
      )
    );
    if (uploadedNodes.some((node) => visible4(node) && UPLOADED_FILE_NAME.test(node.textContent || "") && !optionalAttachmentContext(node))) {
      return true;
    }
    const resumeHeadings = Array.from(doc.querySelectorAll('h2,h3,h4,legend,label,[data-automation-id="formLabel"]')).filter(
      (heading) => visible4(heading) && /resume\s*\/\s*cv|resume|curriculum vitae/i.test((heading.textContent || "").replace(/\s+/g, " ").trim()) && !/additional|optional|cover letter/i.test(heading.textContent || "")
    );
    if (resumeHeadings.some((heading) => UPLOADED_FILE_NAME.test(heading.parentElement?.textContent || ""))) {
      return true;
    }
    return UPLOADED_FILE_NAME.test(page) && /resume|cv|curriculum/i.test(page);
  }
  function requiredResumeMissing(doc) {
    const heading = visibleHeading(doc);
    const text = pageText(doc);
    const stage = detectActiveStage(doc);
    const onExperience = stage.kind === "my_experience" || /my experience/i.test(heading);
    if (!onExperience) {
      return false;
    }
    if (hasUploadedFileEvidence(doc, text)) {
      return false;
    }
    const resumeHeading = Array.from(doc.querySelectorAll('h2,h3,h4,legend,label,[data-automation-id="formLabel"]')).some(
      (node) => visible4(node) && /resume\s*\/\s*cv|^resume$|^cv$/i.test((node.textContent || "").replace(/\s+/g, " ").trim())
    );
    const requiredFile = Array.from(doc.querySelectorAll('input[type="file"]')).some((input) => {
      if (optionalAttachmentContext(input)) {
        return false;
      }
      const context = `${input.getAttribute("aria-label") || ""} ${input.id || ""} ${input.closest("section, div, [data-section]")?.textContent?.slice(0, 120) || ""}`;
      return /resume|cv|curriculum/i.test(context) || input.hasAttribute("required") || input.getAttribute("aria-required") === "true";
    });
    const dropzone = Array.from(doc.querySelectorAll('[data-automation-id*="file-upload"], [data-automation-id*="dropzone"]')).some(
      (node) => visible4(node) && /resume|cv/i.test(node.textContent || "") && !optionalAttachmentContext(node)
    );
    return resumeHeading || requiredFile || dropzone;
  }
  function fileFieldSatisfied(doc, fieldQuestion, required) {
    if (/additional attachment|optional attachment|cover letter/i.test(fieldQuestion)) {
      return true;
    }
    if (!required && !/resume|cv|curriculum/i.test(fieldQuestion)) {
      return true;
    }
    return hasUploadedFileEvidence(doc);
  }
  function hasResumeUploadSuccessEvidence(doc) {
    const text = pageText(doc);
    return RESUME_UPLOAD_SUCCESS_HINTS.test(text) && hasUploadedFileEvidence(doc, text) && nextButtonEnabled(doc);
  }
  function hasVisibleApplicationFields(doc) {
    const fields = scanDocument(doc).filter((field) => field.field_type !== "file" && field.visibility);
    if (fields.some((field) => FORM_FIELD_HINTS.test(field.question_text))) {
      return true;
    }
    if (APPLICATION_HINTS.test(visibleHeading(doc)) && fields.length >= 1) {
      return true;
    }
    return fields.length >= 2 && APPLICATION_HINTS.test(pageText(doc));
  }
  function hasMeaningfulValue(value) {
    const trimmed = (value || "").trim();
    return Boolean(trimmed) && !PLACEHOLDER_VALUES.test(trimmed);
  }
  function detectWorkflowStage(doc, url = "") {
    if (detectLoginWall(doc)) {
      return {
        detected: false,
        stage: "WAITING_FOR_LOGIN",
        workflowStage: "WAITING_FOR_LOGIN",
        fieldCount: 0,
        reason: "Waiting for manual login."
      };
    }
    const fields = scanDocument(doc);
    const answerable = fields.filter((field) => field.field_type !== "file");
    const pageUrl = url || doc.location?.href || "";
    const platform = detectPlatformInDocument(doc, pageUrl);
    const text = pageText(doc);
    const heading = visibleHeading(doc);
    const formVisible = hasVisibleApplicationFields(doc);
    if (isApplicationChoiceModal(doc) && !formVisible) {
      return {
        detected: false,
        stage: heading || "Start Your Application",
        workflowStage: "UNKNOWN",
        fieldCount: 0,
        reason: "Waiting for the application start choice. Autofill with Resume is not an upload page by itself."
      };
    }
    if (!formVisible && RESUME_PROCESSING_HINTS.test(text)) {
      return {
        detected: false,
        stage: "WAITING_FOR_PORTAL_RESUME_PROCESSING",
        workflowStage: "WAITING_FOR_PORTAL_RESUME_PROCESSING",
        fieldCount: 0,
        reason: "Waiting for the employer portal to finish processing the uploaded resume."
      };
    }
    if (!formVisible && RESUME_UPLOAD_IN_PROGRESS_HINTS.test(text) && !hasResumeUploadSuccessEvidence(doc)) {
      return {
        detected: false,
        stage: "RESUME_UPLOAD_IN_PROGRESS",
        workflowStage: "RESUME_UPLOAD_IN_PROGRESS",
        fieldCount: 0,
        reason: "Waiting for the resume upload to finish."
      };
    }
    if (!formVisible && hasResumeUploadSuccessEvidence(doc)) {
      return {
        detected: false,
        stage: "RESUME_UPLOAD_SUCCEEDED",
        workflowStage: "RESUME_UPLOAD_SUCCEEDED",
        fieldCount: 0,
        reason: "Resume uploaded successfully. Continuing to the application form."
      };
    }
    if (requiredResumeMissing(doc)) {
      return {
        detected: false,
        stage: "WAITING_FOR_RESUME_UPLOAD",
        workflowStage: "WAITING_FOR_RESUME_UPLOAD",
        fieldCount: answerable.length,
        reason: "A required Resume/CV attachment is missing. Waiting for the user to upload it."
      };
    }
    if (!formVisible && hasResumeUploadSignals(doc, text, heading)) {
      return {
        detected: false,
        stage: "WAITING_FOR_RESUME_UPLOAD",
        workflowStage: "WAITING_FOR_RESUME_UPLOAD",
        fieldCount: 0,
        reason: "Waiting for the user to upload a resume to the employer portal."
      };
    }
    const hinted = APPLICATION_HINTS.test(text) || platform.isApplicationPage;
    const activeStage = detectActiveStage(doc);
    const reviewOrDisclosure = activeStage.kind === "voluntary_disclosures" || activeStage.reviewActive || /voluntary disclosure|review( your)? application|^review$/i.test(heading);
    const editableApplicationStage = activeStage.kind === "my_information" || activeStage.kind === "my_experience" || activeStage.kind === "application_questions" || activeStage.kind === "voluntary_disclosures" || activeStage.editableForm && activeStage.hasNext;
    if (formVisible || reviewOrDisclosure || editableApplicationStage || hinted && answerable.length >= 1 || answerable.length >= 3) {
      return {
        detected: true,
        stage: heading || "APPLICATION_FORM_READY",
        workflowStage: "APPLICATION_FORM_READY",
        fieldCount: answerable.length,
        reason: platform.isApplicationPage ? platform.reason : "Application form fields were detected on this page."
      };
    }
    return {
      detected: false,
      stage: heading || "UNKNOWN",
      workflowStage: "UNKNOWN",
      fieldCount: answerable.length,
      reason: "No application form is currently visible."
    };
  }
  function detectApplicationForm(doc, url = "") {
    return detectWorkflowStage(doc, url);
  }

  // src/automation/filler.ts
  function searchableRoots(doc) {
    const roots = [doc];
    for (const node of Array.from(doc.querySelectorAll("*"))) {
      if (node.shadowRoot) {
        roots.push(node.shadowRoot);
      }
    }
    for (const frame of Array.from(doc.querySelectorAll("iframe"))) {
      try {
        const child = frame.contentDocument;
        if (child) {
          roots.push(...searchableRoots(child));
        }
      } catch {
      }
    }
    return roots;
  }
  function findFieldElement(doc, field) {
    for (const current of searchableRoots(doc)) {
      if (field.selector) {
        try {
          const found = current.querySelector(field.selector);
          if (found) {
            return found;
          }
        } catch {
        }
      }
      const byId = current instanceof Document ? current.getElementById(field.field_id) : current.querySelector(`#${typeof CSS !== "undefined" && typeof CSS.escape === "function" ? CSS.escape(field.field_id) : field.field_id.replace(/["\\]/g, "\\$&")}`);
      if (byId) {
        return byId;
      }
      const escaped = typeof CSS !== "undefined" && typeof CSS.escape === "function" ? CSS.escape(field.field_id) : field.field_id.replace(/["\\]/g, "\\$&");
      const byName = current.querySelector(`[name="${escaped}"]`);
      if (byName) {
        return byName;
      }
      const byAutomation = current.querySelector(`[data-automation-id="${escaped}"], [data-fkit-id="${escaped}"]`);
      if (byAutomation) {
        return byAutomation;
      }
      const inputs = Array.from(
        current.querySelectorAll(
          'input, textarea, select, button[aria-haspopup], button[data-automation-id], [role="combobox"], [role="radio"], [contenteditable="true"], [data-uxi-widget-type="selectinput"]'
        )
      );
      const labelled = inputs.filter((el) => {
        const attrLabel = (el.getAttribute("aria-label") || el.getAttribute("name") || el.id || "").toLowerCase();
        if (attrLabel && field.question_text.toLowerCase().includes(attrLabel)) {
          return true;
        }
        const scannedQuestion = questionTextFor(el.ownerDocument || doc, el).toLowerCase();
        return Boolean(scannedQuestion) && scannedQuestion === field.question_text.toLowerCase();
      });
      if (labelled.length === 1 || field.field_type === "radio" && labelled.length > 1) {
        return labelled[0] || null;
      }
    }
    return null;
  }
  function meaningful(value) {
    return hasMeaningfulValue(value);
  }
  function validEmail(value) {
    return /^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i.test((value || "").trim());
  }
  function dropdownSelectionVerified(el, expected = "") {
    const kind = detectControlKind(el);
    if (kind !== "custom-dropdown" && kind !== "searchable-dropdown" && kind !== "hierarchical-dropdown" && kind !== "select") {
      return meaningful(readControlValue(el));
    }
    const current = readControlValue(el);
    if (!meaningful(current)) {
      return false;
    }
    if (el instanceof HTMLInputElement && kind === "searchable-dropdown") {
      const selected = el.dataset.selected || el.getAttribute("aria-activedescendant") || "";
      if (!selected) {
        return false;
      }
      return !expected || sourceMatches(selected, expected) || sourceMatches(current, expected);
    }
    if (expected) {
      return sourceMatches(current, expected);
    }
    return true;
  }
  function fieldIsSatisfied(doc, field, expected = "") {
    const el = findFieldElement(doc, field);
    if (!el) {
      return meaningful(field.current_value);
    }
    const kind = detectControlKind(el);
    if (kind === "file") {
      return fileFieldSatisfied(doc, field.question_text, field.required);
    }
    if (kind === "radio") {
      const current2 = readControlValue(el);
      return Boolean(current2) && (!expected || sourceMatches(current2, expected));
    }
    if (kind === "checkbox") {
      const current2 = readControlValue(el) || field.current_value;
      if (!field.required && !expected) {
        return true;
      }
      if (expected && /^(no|false|0)$/i.test(expected)) {
        return !/^(yes|true|checked|on|1)$/i.test(current2);
      }
      return /^(yes|true|checked|on|1)$/i.test(current2) || el instanceof HTMLInputElement && el.checked;
    }
    if (kind === "select" || kind === "multiselect" || kind === "custom-dropdown" || kind === "searchable-dropdown" || kind === "hierarchical-dropdown") {
      return dropdownSelectionVerified(el, expected);
    }
    if (kind === "date") {
      const current2 = readControlValue(el) || field.current_value;
      if (!meaningful(current2)) {
        return false;
      }
      if (!expected) {
        return true;
      }
      const currentYear = current2.match(/(\d{4})/)?.[1] || "";
      const expectedYear = expected.match(/(\d{4})/)?.[1] || "";
      const currentMonth = current2.match(/(?:^|\D)(\d{1,2})(?:\D|$)/)?.[1] || "";
      const expectedMonth = expected.match(/^(\d{1,2})\//)?.[1] || expected.match(/-(\d{2})/)?.[1] || "";
      return Boolean(currentYear && expectedYear && currentYear === expectedYear && (!expectedMonth || currentMonth.padStart(2, "0") === expectedMonth.padStart(2, "0")));
    }
    const current = readControlValue(el) || field.current_value;
    if (/e-?mail/i.test(field.question_text) || field.field_type === "email") {
      return validEmail(current) && (!expected || current.trim().toLowerCase() === expected.trim().toLowerCase());
    }
    return meaningful(current);
  }
  async function fillField(doc, field, decision) {
    const el = findFieldElement(doc, field);
    const currentValue2 = el ? readControlValue(el) || field.current_value : field.current_value;
    const unanswered = !meaningful(currentValue2) && !fieldIsSatisfied(doc, field);
    if (el && wasManuallyEdited(field.field_id, el) && !unanswered) {
      return meaningful(field.current_value) || fieldIsSatisfied(doc, field);
    }
    if (el && isUserEditing(el) && !unanswered) {
      return meaningful(field.current_value) || fieldIsSatisfied(doc, field);
    }
    if (decision.validation_status === "clear_optional") {
      if (!el || !(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) {
        return true;
      }
      if (meaningful(el.value) && field.validation_status !== "invalid" && !wasManuallyEdited(field.field_id, el)) {
        setAutomationBusy(true);
        try {
          const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
          const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
          if (setter) {
            setter.call(el, "");
          } else {
            el.value = "";
          }
          el.dispatchEvent(new Event("input", { bubbles: true }));
          el.dispatchEvent(new Event("change", { bubbles: true }));
        } finally {
          setAutomationBusy(false);
        }
      }
      return !(el.value || "").trim();
    }
    if (el && fieldIsSatisfied(doc, field) && field.validation_status !== "invalid") {
      const kind = detectControlKind(el);
      const current = readControlValue(el) || field.current_value;
      const wantsReplacement = Boolean(
        decision.predicted_answer && decision.source !== "existing_value" && current.trim() !== decision.predicted_answer.trim()
      );
      if (kind === "searchable-dropdown" && el instanceof HTMLInputElement && !el.dataset.selected) {
      } else if (!wantsReplacement && (meaningful(field.current_value) || fieldIsSatisfied(doc, field))) {
        return true;
      }
    }
    if (decision.predicted_answer === null || decision.predicted_answer === void 0 || decision.requires_user_input || decision.abstained) {
      return false;
    }
    if (!el) {
      return false;
    }
    const value = decision.predicted_answer;
    if (field.field_type === "file" || detectControlKind(el) === "file") {
      return fileFieldSatisfied(doc, field.question_text, field.required);
    }
    setAutomationBusy(true);
    try {
      const filled = await interactWithControl(doc, el, value);
      if (!filled) {
        return false;
      }
      if (/e-?mail/i.test(field.question_text) || field.field_type === "email") {
        const accepted = readControlValue(el);
        return validEmail(accepted) && accepted.trim().toLowerCase() === value.trim().toLowerCase();
      }
      return fieldIsSatisfied(doc, field, value) || filled;
    } finally {
      setAutomationBusy(false);
    }
  }
  function errorVisible(node) {
    const el = node;
    if (el.hidden || node.getAttribute("aria-hidden") === "true") {
      return false;
    }
    const style = typeof window !== "undefined" ? window.getComputedStyle(el) : null;
    return !style || style.display !== "none" && style.visibility !== "hidden";
  }
  function collectValidationErrors(doc) {
    const nodes = searchableRoots(doc).flatMap(
      (root) => Array.from(
        root.querySelectorAll(
          '[aria-invalid="true"], .error, .field-error, [role="alert"], .validation-error, [data-automation-id="errorMessage"], [data-automation-id="errorHeading"], [data-automation-id="errorBanner"], [data-automation-id="inputAlert"], [data-automation-id*="error"]'
        )
      )
    ).filter(errorVisible);
    const messages = nodes.map((node) => (node.textContent || "").replace(/\s+/g, " ").trim()).filter((text) => text && !/^(first name|last name|family name|email|phone)(\s*\*)?$/i.test(text));
    const bodyText = (doc.body?.innerText || doc.body?.textContent || "").replace(/\s+/g, " ");
    const patterns = [
      /how did you hear about us\??[^.]{0,80}(required|must have a value|missing)/i,
      /previously been employed[^.]{0,120}(required|must have a value|missing)/i,
      /phone device type[^.]{0,80}(required|must have a value|missing)/i,
      /email[^.]{0,80}(invalid|valid email|email address format)/i,
      /invalid email address format/i,
      /enter a valid format for phone number/i,
      /errors found/i
    ];
    for (const pattern of patterns) {
      const match = bodyText.match(pattern);
      if (match) {
        messages.push(match[0]);
      }
    }
    return [...new Set(messages)];
  }
  function errorMentionsField(errors, field) {
    const question = field.question_text.toLowerCase();
    const tokens = [
      question,
      question.replace(/\?.*$/, "").trim(),
      /e-?mail/i.test(question) ? "email" : "",
      /device type/i.test(question) ? "phone device type" : "",
      /how did you hear/i.test(question) ? "how did you hear" : "",
      /previously been employed|previously worked|former employee/i.test(question) ? "previously" : "",
      /family name|last name/i.test(question) ? "family name" : ""
    ].filter(Boolean);
    return errors.some((error) => {
      const text = error.toLowerCase();
      return tokens.some((token) => token && text.includes(token));
    });
  }
  function blockingValidationErrors(doc) {
    return collectValidationErrors(doc).filter((text) => !/capitali[sz]ation/i.test(text));
  }

  // src/automation/formReadiness.ts
  var FORM_READY_TIMEOUT_MS = 3e4;
  var POLL_MS = 200;
  function visible5(el) {
    let current = el;
    while (current) {
      const html = current;
      if (html.hidden || current.getAttribute("aria-hidden") === "true") {
        return false;
      }
      const style = typeof window !== "undefined" ? window.getComputedStyle(html) : null;
      if (style && (style.display === "none" || style.visibility === "hidden")) {
        return false;
      }
      current = current.parentElement;
    }
    return true;
  }
  function hasLoadingIndicator(doc) {
    const selectors = [
      '[data-automation-id="loadingSpinner"]',
      '[data-automation-id="wd-LoadingPanel"]',
      '[data-automation-id*="loading" i]',
      '[aria-busy="true"]',
      '[role="progressbar"]',
      ".loading-spinner",
      ".wd-loading",
      "#loading",
      '[data-loading="true"]'
    ];
    if (selectors.some((selector) => Array.from(doc.querySelectorAll(selector)).some(visible5))) {
      return true;
    }
    const text = (doc.body?.innerText || "").replace(/\s+/g, " ").trim();
    return /^(loading|please wait|loading\.\.\.)$/i.test(text) || /\bloading (application|form|page)\b/i.test(text);
  }
  function isApplicationRoute(url) {
    return /myworkdayjobs\.com|myworkday\.com/i.test(url) && /\/apply(?:\/|$)|#\/?.*apply/i.test(url);
  }
  function answerableFieldCount(doc) {
    return scanDocument(doc).filter((field) => field.field_type !== "file" && field.visibility).length;
  }
  function isFormHydrated(doc) {
    if (hasLoadingIndicator(doc)) {
      return false;
    }
    const stage = detectActiveStage(doc);
    if (stage.reviewActive) {
      return true;
    }
    const fields = answerableFieldCount(doc);
    if (fields > 0 && (stage.editableForm || stage.kind !== "unknown" || stage.hasNext)) {
      return true;
    }
    return false;
  }
  function isFormSettled(doc) {
    if (hasLoadingIndicator(doc)) {
      return false;
    }
    if (isFormHydrated(doc)) {
      return true;
    }
    const stage = detectActiveStage(doc);
    return Boolean((stage.hasNext || stage.hasSubmit) && stage.kind !== "unknown" && stage.kind !== "resume_upload");
  }
  function looksLikePendingApplication(doc, url = "") {
    if (hasLoadingIndicator(doc)) {
      return true;
    }
    if (isApplicationRoute(url || doc.location?.href || "")) {
      return !isFormHydrated(doc);
    }
    const stage = detectActiveStage(doc);
    if (stage.kind !== "unknown" && stage.kind !== "resume_upload" && !isFormHydrated(doc)) {
      return true;
    }
    const progress = doc.querySelector('[data-automation-id="progressBar"], [aria-label*="progress" i], nav[aria-label*="progress" i]');
    return Boolean(progress && !isFormHydrated(doc));
  }
  async function waitForFormReady(doc, options = {}) {
    const timeoutMs = options.timeoutMs ?? FORM_READY_TIMEOUT_MS;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (options.cancelled?.()) {
        return "cancelled";
      }
      if (isFormHydrated(doc)) {
        return "ready";
      }
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
    if (options.cancelled?.()) {
      return "cancelled";
    }
    return isFormHydrated(doc) ? "ready" : "timeout";
  }

  // src/automation/navigator.ts
  var NEXT_PATTERNS = [/^(next|continue|save and continue|save & continue|proceed|next step)$/i];
  var SUBMIT_PATTERNS = [
    /submit application/i,
    /final submit/i,
    /^submit$/i,
    /complete application/i,
    /^apply$/i,
    /send application/i
  ];
  var BLOCKED_PATTERNS = [
    /create account/i,
    /sign up/i,
    /register/i,
    /pay/i,
    /payment/i,
    /^skip$/i,
    /apply manually/i,
    /autofill with resume/i,
    /upload resume/i,
    /upload cv/i
  ];
  function buttonText(el) {
    return (el.innerText || el.textContent || el.getAttribute("aria-label") || el.getAttribute("value") || "").replace(/\s+/g, " ").trim();
  }
  function isInteractable(el) {
    if (el.hidden || el.getAttribute("aria-hidden") === "true") {
      return false;
    }
    if (el.disabled || el.getAttribute("aria-disabled") === "true") {
      return false;
    }
    let current = el;
    while (current) {
      if (current.hidden || current.getAttribute("aria-hidden") === "true") {
        return false;
      }
      const style = current.style;
      if (style.display === "none" || style.visibility === "hidden") {
        return false;
      }
      if (typeof window !== "undefined" && typeof window.getComputedStyle === "function") {
        const computed = window.getComputedStyle(current);
        if (computed.display === "none" || computed.visibility === "hidden") {
          return false;
        }
      }
      current = current.parentElement;
    }
    return true;
  }
  function searchableDocuments2(doc) {
    const documents = [doc];
    for (const frame of Array.from(doc.querySelectorAll("iframe"))) {
      try {
        const child = frame.contentDocument;
        if (child) {
          documents.push(...searchableDocuments2(child));
        }
      } catch {
      }
    }
    return documents;
  }
  function isProgressNavControl(el) {
    return Boolean(
      el.closest('nav, [data-automation-id="progressBar"], [aria-label*="progress" i], [data-jump]')
    );
  }
  function candidates(doc) {
    return searchableDocuments2(doc).flatMap(
      (current) => Array.from(
        current.querySelectorAll('button, input[type="submit"], input[type="button"], a[role="button"], [role="button"]')
      ).filter((el) => isInteractable(el) && !isProgressNavControl(el))
    );
  }
  function findNextControl(doc) {
    const preferred = candidates(doc).find((el) => {
      const automation = `${el.getAttribute("data-automation-id") || ""} ${el.id || ""}`.toLowerCase();
      return /pagefooternextbutton|bottom-navigation-next-button|nextbutton|wizard-next/.test(automation);
    });
    if (preferred) {
      const text = buttonText(preferred);
      if (!text || !BLOCKED_PATTERNS.some((pattern) => pattern.test(text))) {
        return preferred;
      }
    }
    for (const el of candidates(doc)) {
      const text = buttonText(el);
      if (!text || BLOCKED_PATTERNS.some((pattern) => pattern.test(text))) {
        continue;
      }
      if (NEXT_PATTERNS.some((pattern) => pattern.test(text))) {
        return el;
      }
    }
    return null;
  }
  function findBackControl(doc) {
    for (const el of candidates(doc)) {
      const text = buttonText(el);
      const automation = `${el.getAttribute("data-automation-id") || ""} ${el.id || ""}`.toLowerCase();
      if (/back|previous/.test(automation) || /^(back|previous|go back)$/i.test(text)) {
        return el;
      }
    }
    return null;
  }
  function headingVisible(el) {
    let current = el;
    while (current) {
      const html = current;
      if (html.hidden || current.getAttribute("aria-hidden") === "true") {
        return false;
      }
      const style = typeof window !== "undefined" ? window.getComputedStyle(html) : null;
      if (style && (style.display === "none" || style.visibility === "hidden")) {
        return false;
      }
      current = current.parentElement;
    }
    return true;
  }
  function activeApplicationStage(doc) {
    const detected = detectActiveStage(doc);
    if (detected.label) {
      return detected.label;
    }
    const headings = Array.from(doc.querySelectorAll("h2, h3, h1")).filter(headingVisible);
    const stage = headings.find(
      (heading) => /my information|my experience|application questions|voluntary disclosure|review|upload your resume|experience and eligibility/i.test(
        heading.textContent || ""
      )
    );
    return ((stage || headings[0])?.textContent || "").replace(/\s+/g, " ").trim();
  }
  function findSubmitControl(doc) {
    for (const el of candidates(doc)) {
      const text = buttonText(el);
      if (!text || BLOCKED_PATTERNS.some((pattern) => pattern.test(text))) {
        continue;
      }
      if (NEXT_PATTERNS.some((pattern) => pattern.test(text))) {
        continue;
      }
      if (SUBMIT_PATTERNS.some((pattern) => pattern.test(text))) {
        return el;
      }
    }
    return null;
  }
  function clickControl(el) {
    el.click();
  }
  function findSectionControl(doc, section) {
    const wanted = section.replace(/\s+/g, " ").trim().toLowerCase();
    if (!wanted) {
      return null;
    }
    const nodes = Array.from(
      doc.querySelectorAll(
        '[data-automation-id="progressBar"] button, [data-automation-id*="progressBar"] button, [data-automation-id*="edit"], button, a, [role="button"]'
      )
    );
    return nodes.find((el) => {
      const text = buttonText(el).toLowerCase();
      return text === wanted || text.includes(wanted) || wanted.includes(text);
    }) || null;
  }
  function isReviewStage(doc) {
    return isFinalReviewPage(doc);
  }
  function detectConfirmation(doc) {
    const confirm = doc.querySelector("#confirm, [data-confirmation], .confirmation, .application-confirmation");
    if (confirm instanceof HTMLElement) {
      const hidden = confirm.hidden || confirm.getAttribute("aria-hidden") === "true" || typeof window !== "undefined" && window.getComputedStyle(confirm).display === "none";
      if (hidden) {
      } else if ((confirm.innerText || "").trim()) {
        const visibleText = (confirm.innerText || "").replace(/\s+/g, " ");
        const ref = visibleText.match(/(?:reference|confirmation|application)\s*(?:number|id|#)?\s*[:#]?\s*([A-Z0-9-]{4,})/i);
        return { confirmed: true, evidence: ref ? `${visibleText.slice(0, 80)} ${ref[1]}` : visibleText.slice(0, 120) };
      }
    }
    if (isReviewStage(doc) && findSubmitControl(doc)) {
      return { confirmed: false, evidence: "" };
    }
    const text = (doc.body?.innerText || "").replace(/\s+/g, " ");
    const patterns = [
      /application (has been )?submitted/i,
      /thank you for applying/i,
      /we have received your application/i,
      /application received/i,
      /successfully submitted/i,
      /your application is complete/i
    ];
    for (const pattern of patterns) {
      const match = text.match(pattern);
      if (match) {
        const ref = text.match(/(?:reference|confirmation|application)\s*(?:number|id|#)?\s*[:#]?\s*([A-Z0-9-]{4,})/i);
        return { confirmed: true, evidence: ref ? `${match[0]} ${ref[1]}` : match[0] };
      }
    }
    return { confirmed: false, evidence: "" };
  }

  // src/shared/automationTypes.ts
  var DEFAULT_AUTOMATION_STATUS = {
    state: "IDLE",
    backendConnected: false,
    modelAvailable: false,
    company: "",
    jobTitle: "",
    detectedFields: 0,
    completedFields: 0,
    currentAction: "Idle",
    progress: 0,
    paused: false,
    lastError: "",
    workflowStage: "",
    blockingReason: ""
  };

  // src/shared/backend.ts
  var BACKEND_BASE = "http://127.0.0.1:8765";
  var TOKEN_STORAGE_KEY = "katomation_backend_token";
  var AUTOMATION_PREFS_KEY = "katomation_automation_prefs";
  var AUTHORIZED_ORIGINS_KEY = "katomation_authorized_origins";
  var DEFAULT_AUTOMATION_PREFS = {
    automaticApplication: true,
    automaticSubmission: false
  };
  function isExtensionContext() {
    return typeof location !== "undefined" && location.protocol === "chrome-extension:";
  }
  function createRequestId() {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
    return `req_${Date.now()}_${Math.random().toString(16).slice(2)}`;
  }
  function logStage(stage, details) {
    console.info("[katomation]", { stage, ...details });
  }
  async function ensurePaired() {
    const stored = await chrome.storage.local.get(TOKEN_STORAGE_KEY);
    const existing = stored[TOKEN_STORAGE_KEY];
    if (typeof existing === "string" && existing.trim()) {
      return existing.trim();
    }
    if (isExtensionContext()) {
      return pairWithBackend();
    }
    const response = await chrome.runtime.sendMessage({ type: "ENSURE_PAIRED" });
    if (response && "token" in response && response.ok && response.token) {
      return response.token;
    }
    throw new Error(response && "error" in response ? response.error : "Unable to pair with the local KAtomation backend.");
  }
  async function getBackendToken() {
    return ensurePaired();
  }
  async function pairWithBackend() {
    if (!isExtensionContext()) {
      throw new Error("Pairing must run in the extension service worker.");
    }
    const requestId = createRequestId();
    logStage("pair_start", { requestId, context: "extension" });
    const response = await fetch(`${BACKEND_BASE}/v1/pair`, {
      method: "GET",
      headers: { Accept: "application/json" }
    });
    logStage("pair_finish", { requestId, status: response.status });
    if (!response.ok) {
      throw new Error("Unable to pair with the local KAtomation backend.");
    }
    const payload = await response.json();
    if (!payload.token) {
      throw new Error("Backend pairing response did not include a token.");
    }
    await chrome.storage.local.set({ [TOKEN_STORAGE_KEY]: payload.token });
    return payload.token;
  }
  function headersToRecord(headers) {
    const record = {};
    headers.forEach((value, key) => {
      if (key.toLowerCase() !== "authorization") {
        record[key] = value;
      }
    });
    return record;
  }
  async function proxyBackendFetch(path, init = {}) {
    const requestId = createRequestId();
    const method = (init.method || "GET").toUpperCase();
    const headers = new Headers(init.headers);
    if (!headers.has("Accept")) {
      headers.set("Accept", "application/json");
    }
    logStage("content_proxy_start", {
      requestId,
      path,
      method,
      context: "content_script",
      pageOrigin: typeof location !== "undefined" ? location.origin : ""
    });
    const proxyMessage = {
      type: "BACKEND_REQUEST",
      requestId,
      path,
      method,
      headers: headersToRecord(headers)
    };
    if (typeof init.body === "string") {
      proxyMessage.body = init.body;
    }
    const proxied = await chrome.runtime.sendMessage(proxyMessage);
    if (!proxied) {
      logStage("content_proxy_finish", { requestId, path, status: 0, error: "No background response" });
      throw new Error("Application API proxy returned no response.");
    }
    logStage("content_proxy_finish", {
      requestId,
      path,
      status: proxied.status,
      error: proxied.error || ""
    });
    if (proxied.error && proxied.status === 0) {
      throw new Error(proxied.error);
    }
    return new Response(proxied.body, {
      status: proxied.status || 502,
      headers: { "Content-Type": "application/json" }
    });
  }
  async function backendFetch(path, init = {}) {
    if (!isExtensionContext()) {
      return proxyBackendFetch(path, init);
    }
    const requestId = createRequestId();
    const token = await getBackendToken();
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${token}`);
    if (!headers.has("Accept")) {
      headers.set("Accept", "application/json");
    }
    logStage("extension_fetch_start", {
      requestId,
      path,
      method: (init.method || "GET").toUpperCase(),
      context: "extension"
    });
    let response = await fetch(`${BACKEND_BASE}${path}`, { ...init, headers });
    if (response.status === 401) {
      await chrome.storage.local.remove(TOKEN_STORAGE_KEY);
      const refreshed = await pairWithBackend();
      headers.set("Authorization", `Bearer ${refreshed}`);
      response = await fetch(`${BACKEND_BASE}${path}`, { ...init, headers });
    }
    logStage("extension_fetch_finish", { requestId, path, status: response.status });
    return response;
  }
  async function backendJson(path, init = {}) {
    const response = await backendFetch(path, init);
    if (!response.ok) {
      const detail = await response.text();
      throw new Error(`Application API ${path} failed: ${response.status} ${detail}`);
    }
    return await response.json();
  }
  async function getAutomationPrefs() {
    const stored = await chrome.storage.local.get(AUTOMATION_PREFS_KEY);
    const raw = stored[AUTOMATION_PREFS_KEY];
    let backendApplication = DEFAULT_AUTOMATION_PREFS.automaticApplication;
    let backendSubmission = DEFAULT_AUTOMATION_PREFS.automaticSubmission;
    try {
      const status2 = await backendJson("/v1/status");
      if (typeof status2.automatic_application === "boolean") {
        backendApplication = status2.automatic_application;
      }
      if (typeof status2.automatic_submission === "boolean") {
        backendSubmission = status2.automatic_submission;
      }
    } catch {
    }
    return {
      automaticApplication: raw?.automaticApplication ?? backendApplication,
      automaticSubmission: raw?.automaticSubmission ?? backendSubmission
    };
  }
  function isLoopbackOrigin(origin) {
    try {
      const parsed = new URL(origin);
      return parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost";
    } catch {
      return false;
    }
  }
  function isKnownApplicationHost(origin) {
    try {
      const host = new URL(origin).hostname.toLowerCase();
      return host.endsWith("myworkdayjobs.com") || host.endsWith("myworkday.com") || host.endsWith("greenhouse.io") || host.endsWith("lever.co") || host.endsWith("ashbyhq.com") || host.endsWith("smartrecruiters.com") || host.endsWith("icims.com") || host.endsWith("taleo.net") || host.endsWith("successfactors.com");
    } catch {
      return false;
    }
  }
  async function getAuthorizedOrigins() {
    const stored = await chrome.storage.local.get(AUTHORIZED_ORIGINS_KEY);
    const raw = stored[AUTHORIZED_ORIGINS_KEY];
    return Array.isArray(raw) ? raw.filter((item) => typeof item === "string") : [];
  }
  async function authorizeOrigin(origin) {
    const current = await getAuthorizedOrigins();
    if (!current.includes(origin)) {
      await chrome.storage.local.set({ [AUTHORIZED_ORIGINS_KEY]: [...current, origin] });
    }
  }
  async function isOriginAuthorized(origin) {
    if (isLoopbackOrigin(origin) || isKnownApplicationHost(origin)) {
      return true;
    }
    const authorized = await getAuthorizedOrigins();
    return authorized.includes(origin);
  }

  // src/automation/experienceReconcile.ts
  var RECORD_WAIT_MS = 8e3;
  var pendingAdds = {
    employment: 0,
    education: 0,
    website: 0
  };
  var automationCreated = {
    employment: 0,
    education: 0,
    website: 0
  };
  var reconcileChain = Promise.resolve();
  function visible6(el) {
    let current = el;
    while (current) {
      const html = current;
      if (html.hidden || current.getAttribute("aria-hidden") === "true") {
        return false;
      }
      const style = typeof window !== "undefined" ? window.getComputedStyle(html) : null;
      if (style && (style.display === "none" || style.visibility === "hidden")) {
        return false;
      }
      current = current.parentElement;
    }
    return true;
  }
  function present(el) {
    if (!el.isConnected) {
      return false;
    }
    const page = el.closest('.page, [data-step], [data-automation-id="myExperiencePage"]');
    if (page && page !== el && !visible6(page)) {
      return false;
    }
    return visible6(el) || Boolean(el.querySelector("input, textarea, select, button"));
  }
  function outermost(nodes) {
    const unique = Array.from(new Set(nodes));
    return unique.filter((node) => !unique.some((other) => other !== node && other.contains(node)));
  }
  function textOf4(el) {
    return (el?.textContent || "").replace(/\s+/g, " ").trim();
  }
  function buttonText2(button) {
    return (button.textContent || "").replace(/\s+/g, " ").trim().toLowerCase();
  }
  function headingMatches(kind, text) {
    if (kind === "employment") {
      return /^(work experience|employment|employment history|professional experience)$/i.test(text);
    }
    return /^(education|education history|academic background)$/i.test(text);
  }
  function numberedHeading(kind, text) {
    if (kind === "employment") {
      return /^(work experience|employment|job)\s*\d+/i.test(text);
    }
    return /^education\s*\d+/i.test(text);
  }
  function sectionRootFromHeading(doc, kind) {
    const headings = Array.from(doc.querySelectorAll('h2,h3,h4,legend,[data-automation-id="formLabel"], [data-section-title]')).filter(
      (heading) => visible6(heading) && headingMatches(kind, textOf4(heading))
    );
    for (const heading of headings) {
      let node = heading.parentElement;
      for (let depth = 0; depth < 8 && node; depth += 1) {
        const otherKind = kind === "employment" ? "education" : "employment";
        const containsOther = Array.from(node.querySelectorAll("h2,h3,h4,legend")).some(
          (item) => item !== heading && headingMatches(otherKind, textOf4(item))
        );
        const containsWebsites = Array.from(node.querySelectorAll("h2,h3,h4,legend")).some(
          (item) => /^(websites?|web addresses?)$/i.test(textOf4(item))
        );
        const add = Array.from(node.querySelectorAll("button")).some(
          (button) => /^(add|add another)$/.test(buttonText2(button)) || /add (another )?(work experience|education|employment)/.test(buttonText2(button)) || /^(add|add another)$/i.test(button.getAttribute("data-automation-id") || "")
        );
        if (!containsOther && !containsWebsites && add) {
          return node;
        }
        node = node.parentElement;
      }
    }
    return null;
  }
  function sectionRoot(doc, kind) {
    const attributed = kind === "employment" ? doc.querySelector('[data-automation-id="workExperienceSection"], [data-section="experience"]') : doc.querySelector('[data-automation-id="educationSection"], [data-section="education"]');
    if (attributed && visible6(attributed)) {
      return attributed;
    }
    return sectionRootFromHeading(doc, kind);
  }
  function attributedRecords(doc, kind) {
    const selector = kind === "employment" ? '[data-automation-id^="workExperience-"], [data-automation-id*="workExperience-"], .experience-entry, [data-record="employment"]' : '[data-automation-id^="education-"], [data-automation-id*="education-"], .education-entry, [data-record="education"]';
    return outermost(Array.from(doc.querySelectorAll(selector)).filter((node) => present(node) && !/Section$/i.test(node.getAttribute("data-automation-id") || "")));
  }
  function headingRecords(doc, kind) {
    const headings = Array.from(doc.querySelectorAll('h2,h3,h4,legend,[data-automation-id="panelSet-legend"], [data-automation-id="formLabel"]')).filter(
      (heading) => present(heading) && numberedHeading(kind, textOf4(heading))
    );
    const records = [];
    for (const heading of headings) {
      let node = heading.parentElement;
      for (let depth = 0; depth < 6 && node; depth += 1) {
        const numbered = Array.from(node.querySelectorAll("h2,h3,h4,legend")).filter((item) => numberedHeading(kind, textOf4(item)));
        if (numbered.length === 1 && node.querySelector("input, textarea, select, button")) {
          records.push(node);
          break;
        }
        node = node.parentElement;
      }
    }
    return outermost(records);
  }
  function fieldClusterRecords(doc, kind) {
    const root = sectionRoot(doc, kind) || doc.body;
    if (!root) {
      return [];
    }
    const anchors = kind === "employment" ? Array.from(
      root.querySelectorAll(
        '[data-automation-id="jobTitle"], [data-automation-id="formField-jobTitle"], [data-automation-id="company"], input.company, input[id*="company" i], input[name*="company" i]'
      )
    ) : Array.from(
      root.querySelectorAll(
        '[data-automation-id="school"], [data-automation-id="formField-school"], [data-automation-id="degree"], input.school, select.degree, input[id*="school" i]'
      )
    );
    const records = [];
    for (const anchor of anchors.filter((node) => present(node))) {
      let node = anchor.parentElement;
      let chosen = null;
      for (let depth = 0; depth < 8 && node && node !== root; depth += 1) {
        const deleteButton = Array.from(node.querySelectorAll("button")).some((button) => /delete|remove/i.test(buttonText2(button) + (button.getAttribute("data-automation-id") || "")));
        const heading = Array.from(node.querySelectorAll("h3,h4,legend")).some((item) => numberedHeading(kind, textOf4(item)));
        if (deleteButton || heading || node.querySelectorAll("input, textarea, select").length >= 2) {
          chosen = node;
          if (deleteButton || heading) {
            break;
          }
        }
        node = node.parentElement;
      }
      if (chosen) {
        records.push(chosen);
      }
    }
    return outermost(records);
  }
  function discoverExperienceRecords(doc, kind) {
    const attributed = attributedRecords(doc, kind);
    if (attributed.length > 0) {
      return attributed;
    }
    const headed = headingRecords(doc, kind);
    if (headed.length > 0) {
      return headed;
    }
    return fieldClusterRecords(doc, kind);
  }
  function inputValue(root, selectors) {
    const el = root.querySelector(selectors);
    return (el?.value || "").trim();
  }
  function recordSnapshot(record, kind) {
    if (kind === "employment") {
      const company = inputValue(record, 'input.company, input[id*="company" i], input[name*="company" i], [data-automation-id="company"]');
      const title = inputValue(record, 'input.title, input[id*="title" i], input[id*="jobTitle" i], [data-automation-id="jobTitle"]');
      const identity2 = [company, title].filter(Boolean).join("|").toLowerCase();
      return { element: record, identity: identity2, empty: !company && !title };
    }
    const school = inputValue(record, 'input.school, input[id*="school" i], input[id*="institution" i], [data-automation-id="school"]');
    const degree = inputValue(record, 'select.degree, input.degree, [data-automation-id="degree"]');
    const identity = [school, degree].filter(Boolean).join("|").toLowerCase();
    return { element: record, identity, empty: !school && !degree };
  }
  function profileIdentity(kind, item) {
    if (kind === "employment") {
      const employment = item;
      return [employment.company || "", employment.job_title || ""].filter(Boolean).join("|").toLowerCase();
    }
    const education = item;
    return [education.institution || "", education.degree || ""].filter(Boolean).join("|").toLowerCase();
  }
  function identitiesMatch(portal, profile) {
    if (!portal || !profile) {
      return false;
    }
    if (portal === profile) {
      return true;
    }
    const [leftA, leftB] = portal.split("|");
    const [rightA, rightB] = profile.split("|");
    return Boolean(leftA && rightA && (leftA.includes(rightA) || rightA.includes(leftA)) || leftB && rightB && (leftB.includes(rightB) || rightB.includes(leftB)));
  }
  function matchRecords(records, profileIds) {
    const unused = [...records];
    const matched = [];
    let unmatchedProfile = 0;
    for (const profileId of profileIds) {
      const exact = unused.findIndex((record) => identitiesMatch(record.identity, profileId));
      if (exact >= 0) {
        matched.push(unused.splice(exact, 1)[0]);
        continue;
      }
      unmatchedProfile += 1;
    }
    const take = (record) => {
      const index = unused.indexOf(record);
      if (index >= 0) {
        unused.splice(index, 1);
      }
      matched.push(record);
      unmatchedProfile -= 1;
    };
    const empty = unused.filter((record) => record.empty);
    while (unmatchedProfile > 0 && empty.length > 0) {
      take(empty.shift());
    }
    while (unmatchedProfile > 0 && unused.length > 0) {
      take(unused[0]);
    }
    return { matched, unmatchedProfile, extras: unused };
  }
  function findAddButton(doc, kind) {
    const attributed = kind === "employment" ? Array.from(doc.querySelectorAll('[data-automation-id*="workExperience"], [data-section="experience"]')) : Array.from(doc.querySelectorAll('[data-automation-id*="education"], [data-section="education"]'));
    const headingRoot = sectionRootFromHeading(doc, kind);
    const roots = outermost([...attributed.filter(visible6), ...headingRoot ? [headingRoot] : []]);
    if (roots.length === 0) {
      return null;
    }
    const buttons = roots.flatMap((root) => Array.from(root.querySelectorAll("button"))).filter(visible6);
    const preferred = buttons.find((button) => {
      const text = buttonText2(button);
      const automation = (button.getAttribute("data-automation-id") || "").toLowerCase();
      if (kind === "employment") {
        return /add (another )?(work experience|employment|job|role)/.test(text) || automation === "add" || automation === "add another";
      }
      return /add (another )?education/.test(text) || automation === "add" || automation === "add another";
    });
    if (preferred) {
      return preferred;
    }
    return buttons.find((button) => /^(add|add another)$/.test(buttonText2(button))) || null;
  }
  function pageLooksLikeExperience(doc) {
    const detected = detectActiveStage(doc);
    if (detected.kind === "my_information" || detected.kind === "application_questions" || detected.kind === "voluntary_disclosures" || detected.kind === "review") {
      return false;
    }
    if (detected.kind === "my_experience") {
      return true;
    }
    const heading = detected.label.toLowerCase();
    if (/my information|contact information|application questions|voluntary|review/.test(heading)) {
      return false;
    }
    if (/my experience|work experience|employment history|^education$/.test(heading)) {
      return true;
    }
    return discoverExperienceRecords(doc, "employment").length > 0 || discoverExperienceRecords(doc, "education").length > 0;
  }
  function findDeleteButton(record) {
    const buttons = Array.from(record.querySelectorAll('button, [role="button"]')).filter(visible6);
    return buttons.find((button) => {
      const label = `${buttonText2(button)} ${button.getAttribute("aria-label") || ""} ${button.getAttribute("data-automation-id") || ""}`;
      return /delete|remove|panel-set-delete-button/i.test(label);
    }) || null;
  }
  async function waitForRecordCount(doc, kind, minimum) {
    const deadline = Date.now() + RECORD_WAIT_MS;
    let count = discoverExperienceRecords(doc, kind).length;
    while (Date.now() < deadline && count < minimum) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      count = discoverExperienceRecords(doc, kind).length;
    }
    return count;
  }
  async function withReconcileLock(work) {
    const run = reconcileChain.then(work, work);
    reconcileChain = run.then(
      () => void 0,
      () => void 0
    );
    return run;
  }
  async function cleanupDuplicates(doc, kind, profileItems) {
    const profileIds = profileItems.map((item) => profileIdentity(kind, item));
    let records = discoverExperienceRecords(doc, kind).map((record) => recordSnapshot(record, kind));
    let matching = matchRecords(records, profileIds);
    if (matching.extras.length === 0) {
      return { ok: true, reason: "" };
    }
    for (const extra of matching.extras) {
      const duplicateIdentity = Boolean(extra.identity) && matching.matched.some((record) => identitiesMatch(record.identity, extra.identity));
      const automationEmpty = extra.empty && matching.matched.length >= profileItems.length;
      if (!duplicateIdentity && !automationEmpty) {
        return {
          ok: false,
          reason: `Extra ${kind} records are present and cannot be identified as automation duplicates.`
        };
      }
      const remove = findDeleteButton(extra.element);
      if (!remove) {
        return {
          ok: false,
          reason: `An extra ${kind} record looks like an automation duplicate, but no Delete control was found.`
        };
      }
      const before = records.length;
      remove.click();
      const deadline = Date.now() + RECORD_WAIT_MS;
      while (Date.now() < deadline && discoverExperienceRecords(doc, kind).length >= before) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      records = discoverExperienceRecords(doc, kind).map((record) => recordSnapshot(record, kind));
      matching = matchRecords(records, profileIds);
    }
    if (discoverExperienceRecords(doc, kind).length > profileItems.length) {
      return { ok: false, reason: `Duplicate ${kind} records remain after cleanup.` };
    }
    return { ok: true, reason: "" };
  }
  async function reconcileKind(doc, kind, profileItems) {
    const needed = profileItems.length;
    if (needed === 0) {
      return { ok: true, reason: "" };
    }
    if (pendingAdds[kind] > 0) {
      await waitForRecordCount(doc, kind, discoverExperienceRecords(doc, kind).length + pendingAdds[kind]);
      pendingAdds[kind] = 0;
    }
    let records = discoverExperienceRecords(doc, kind).map((record) => recordSnapshot(record, kind));
    const profileIds = profileItems.map((item) => profileIdentity(kind, item));
    let matching = matchRecords(records, profileIds);
    let guard = 0;
    while (matching.unmatchedProfile > 0 && guard < needed + 1) {
      if (pendingAdds[kind] > 0) {
        await waitForRecordCount(doc, kind, records.length + 1);
        pendingAdds[kind] = 0;
        records = discoverExperienceRecords(doc, kind).map((record) => recordSnapshot(record, kind));
        matching = matchRecords(records, profileIds);
        continue;
      }
      const add = findAddButton(doc, kind);
      if (!add) {
        return { ok: false, reason: `A verified ${kind} record is missing and no Add control was found.` };
      }
      const before = discoverExperienceRecords(doc, kind).length;
      pendingAdds[kind] += 1;
      automationCreated[kind] += 1;
      add.click();
      guard += 1;
      const after = await waitForRecordCount(doc, kind, before + 1);
      pendingAdds[kind] = Math.max(0, pendingAdds[kind] - Math.max(0, after - before));
      records = discoverExperienceRecords(doc, kind).map((record) => recordSnapshot(record, kind));
      matching = matchRecords(records, profileIds);
      if (after <= before) {
        return { ok: false, reason: `The new ${kind} record did not finish rendering.` };
      }
    }
    const cleanup = await cleanupDuplicates(doc, kind, profileItems);
    if (!cleanup.ok) {
      return cleanup;
    }
    const finalCount = discoverExperienceRecords(doc, kind).length;
    if (finalCount < needed) {
      return { ok: false, reason: `Expected ${needed} ${kind} record(s) and found ${finalCount}.` };
    }
    if (finalCount > needed) {
      return { ok: false, reason: `Found ${finalCount} ${kind} records for ${needed} verified profile record(s).` };
    }
    return { ok: true, reason: "" };
  }
  async function loadProfile() {
    try {
      return await backendJson("/v1/profile");
    } catch {
      return null;
    }
  }
  async function reconcileExperienceRecords(doc, profile) {
    return withReconcileLock(async () => {
      if (!pageLooksLikeExperience(doc)) {
        return { ok: true, reason: "", employmentCount: 0, educationCount: 0, websiteCount: 0 };
      }
      const employment = (profile.employment || []).filter((item) => (item.company || item.job_title || "").trim());
      const education = (profile.education || []).filter((item) => (item.institution || item.degree || "").trim());
      const employmentResult = await reconcileKind(doc, "employment", employment);
      if (!employmentResult.ok) {
        return {
          ok: false,
          reason: employmentResult.reason,
          employmentCount: discoverExperienceRecords(doc, "employment").length,
          educationCount: discoverExperienceRecords(doc, "education").length,
          websiteCount: websiteInputs(doc).length
        };
      }
      const educationResult = await reconcileKind(doc, "education", education);
      return {
        ok: educationResult.ok,
        reason: educationResult.reason,
        employmentCount: discoverExperienceRecords(doc, "employment").length,
        educationCount: discoverExperienceRecords(doc, "education").length,
        websiteCount: websiteInputs(doc).length
      };
    });
  }
  async function ensureMissingExperienceRecords(doc) {
    if (!pageLooksLikeExperience(doc)) {
      return { ok: true, reason: "", employmentCount: 0, educationCount: 0, websiteCount: 0 };
    }
    const profile = await loadProfile();
    if (!profile) {
      return { ok: true, reason: "", employmentCount: 0, educationCount: 0, websiteCount: 0 };
    }
    return reconcileExperienceRecords(doc, profile);
  }
  function normalizeUrl(value) {
    return (value || "").trim().replace(/\/+$/, "").toLowerCase();
  }
  function websiteSectionRoots(doc) {
    const attributed = Array.from(
      doc.querySelectorAll(
        '[data-automation-id*="website" i], [data-section="websites"], [data-record="website"], .website-entry, [data-automation-id*="socialNetwork" i]'
      )
    ).filter(visible6);
    const headings = Array.from(
      doc.querySelectorAll('h2,h3,h4,legend,[data-section-title],[data-automation-id="formLabel"], span, div')
    ).filter((heading) => /^(websites?|web addresses?|online presence)$/i.test(textOf4(heading)));
    const fromHeadings = [];
    for (const heading of headings) {
      let node = heading.parentElement;
      for (let depth = 0; depth < 8 && node; depth += 1) {
        const hasExperience = Boolean(
          node.querySelector('[data-automation-id*="workExperience"], [data-automation-id*="education"], .experience-entry, .education-entry')
        );
        const add = Array.from(node.querySelectorAll("button")).some(
          (button) => /^(add|add another|add website)$/i.test((button.textContent || "").replace(/\s+/g, " ").trim())
        );
        if (!hasExperience && (add || node.querySelector("input"))) {
          fromHeadings.push(node);
          break;
        }
        node = node.parentElement;
      }
    }
    return outermost([.../* @__PURE__ */ new Set([...attributed, ...fromHeadings])]);
  }
  function websiteInputs(doc) {
    const inputs = websiteSectionRoots(doc).flatMap(
      (root) => Array.from(root.querySelectorAll("input")).filter((input) => {
        if (!visible6(input) || input.type === "hidden" || input.type === "file" || input.type === "checkbox" || input.type === "radio") {
          return false;
        }
        const label = `${input.getAttribute("aria-label") || ""} ${input.getAttribute("name") || ""} ${input.id || ""} ${input.placeholder || ""} ${input.closest("label")?.textContent || ""} ${input.closest('[data-automation-id^="formField-"]')?.textContent || ""}`;
        if (/linkedin|github|twitter|facebook|instagram/i.test(label)) {
          return false;
        }
        return input.type === "url" || input.type === "text" || /url|website|web address|portfolio|http/i.test(label) || input.classList.contains("website-url");
      })
    );
    return Array.from(new Set(inputs));
  }
  function findWebsiteAddButton(roots) {
    const buttons = roots.flatMap((root) => Array.from(root.querySelectorAll("button")));
    const preferred = buttons.find(
      (button) => /add (another )?(website|url|web address)/i.test((button.textContent || "").replace(/\s+/g, " ").trim())
    );
    if (preferred) {
      return preferred;
    }
    return buttons.find((button) => /^(add|add another)$/i.test((button.textContent || "").replace(/\s+/g, " ").trim())) || null;
  }
  function setInputValue(input, value) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    if (setter) {
      setter.call(input, value);
    } else {
      input.value = value;
    }
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    input.dispatchEvent(new Event("blur", { bubbles: true }));
  }
  async function reconcileWebsite(doc, portfolio) {
    const inputs = websiteInputs(doc);
    const matches = inputs.filter((input) => normalizeUrl(input.value).includes(normalizeUrl(portfolio)));
    if (matches.length > 1) {
      for (const extra of matches.slice(1)) {
        setInputValue(extra, "");
      }
    }
    if (websiteInputs(doc).some((input) => normalizeUrl(input.value).includes(normalizeUrl(portfolio)))) {
      return;
    }
    let empty = websiteInputs(doc).find((input) => !input.value.trim());
    if (!empty) {
      if (pendingAdds.website > 0) {
        const deadline = Date.now() + RECORD_WAIT_MS;
        while (Date.now() < deadline && websiteInputs(doc).length === 0) {
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        pendingAdds.website = 0;
        empty = websiteInputs(doc).find((input) => !input.value.trim());
      }
    }
    if (!empty) {
      const add = findWebsiteAddButton(websiteSectionRoots(doc));
      if (!add) {
        return;
      }
      pendingAdds.website += 1;
      automationCreated.website += 1;
      add.click();
      const deadline = Date.now() + RECORD_WAIT_MS;
      while (Date.now() < deadline && websiteInputs(doc).length === 0) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      pendingAdds.website = 0;
      empty = websiteInputs(doc).find((input) => !input.value.trim());
    }
    if (!empty) {
      return;
    }
    setInputValue(empty, portfolio);
    await new Promise((resolve) => setTimeout(resolve, 80));
  }
  async function ensurePortfolioWebsite(doc) {
    if (!pageLooksLikeExperience(doc)) {
      return;
    }
    const profile = await loadProfile();
    if (!profile) {
      return;
    }
    const portfolio = (profile.links?.portfolio_url || profile.links?.personal_website || "").trim();
    if (!portfolio) {
      return;
    }
    if (websiteSectionRoots(doc).length === 0) {
      return;
    }
    await withReconcileLock(() => reconcileWebsite(doc, portfolio));
  }
  async function portfolioWebsiteSatisfied(doc) {
    if (!pageLooksLikeExperience(doc)) {
      return true;
    }
    if (websiteSectionRoots(doc).length === 0) {
      return true;
    }
    const profile = await loadProfile();
    if (!profile) {
      return true;
    }
    const portfolio = (profile.links?.portfolio_url || profile.links?.personal_website || "").trim();
    if (!portfolio) {
      return true;
    }
    const matches = websiteInputs(doc).filter((input) => normalizeUrl(input.value).includes(normalizeUrl(portfolio)));
    return matches.length === 1;
  }
  async function verifyExperienceReconciliation(doc) {
    if (!pageLooksLikeExperience(doc)) {
      return { ok: true, reason: "", employmentCount: 0, educationCount: 0, websiteCount: 0 };
    }
    const profile = await loadProfile();
    if (!profile) {
      return { ok: true, reason: "", employmentCount: 0, educationCount: 0, websiteCount: 0 };
    }
    const result = await reconcileExperienceRecords(doc, profile);
    if (!result.ok) {
      return result;
    }
    const employmentNeeded = (profile.employment || []).filter((item) => (item.company || item.job_title || "").trim()).length;
    const educationNeeded = (profile.education || []).filter((item) => (item.institution || item.degree || "").trim()).length;
    if (result.employmentCount !== employmentNeeded || result.educationCount !== educationNeeded) {
      return {
        ...result,
        ok: false,
        reason: `My Experience still has ${result.employmentCount} employment and ${result.educationCount} education records; verified profile requires ${employmentNeeded} and ${educationNeeded}.`
      };
    }
    const portfolio = (profile.links?.portfolio_url || profile.links?.personal_website || "").trim();
    if (portfolio && websiteSectionRoots(doc).length > 0) {
      const matches = websiteInputs(doc).filter((input) => normalizeUrl(input.value).includes(normalizeUrl(portfolio)));
      if (matches.length !== 1) {
        return { ...result, ok: false, reason: "The portfolio website is missing or duplicated." };
      }
    }
    return result;
  }

  // src/automation/consent.ts
  var sessionAuthorized = /* @__PURE__ */ new Set();
  function textOf5(el) {
    return (el?.textContent || "").replace(/\s+/g, " ").trim();
  }
  function visible7(el) {
    let current = el;
    while (current) {
      const html = current;
      if (html.hidden || current.getAttribute("aria-hidden") === "true") {
        return false;
      }
      const style = typeof window !== "undefined" ? window.getComputedStyle(html) : null;
      if (style && (style.display === "none" || style.visibility === "hidden")) {
        return false;
      }
      current = current.parentElement;
    }
    return true;
  }
  function consentKey(employer, consentType, policyVersion) {
    return `${employer}|${consentType}|${policyVersion}`.toLowerCase();
  }
  function classifyConsent(question) {
    if (/marketing|job alerts|promotional/i.test(question)) {
      return null;
    }
    if (/privacy/i.test(question)) {
      return "privacy";
    }
    if (/terms and conditions|terms of use|i have read and consent/i.test(question)) {
      return "terms";
    }
    if (/consent|agree/i.test(question) && /read|terms|policy/i.test(question)) {
      return "terms";
    }
    return null;
  }
  function employerFromQuestion(question) {
    const named = question.match(
      /(?:the\s+)?([A-Z][A-Za-z0-9&.\-]+(?:\s+[A-Z][A-Za-z0-9&.\-]+)*)\s+(?:privacy policy|terms and conditions|terms of use)/
    );
    return (named?.[1] || "").trim();
  }
  function employerFromDocument(doc) {
    return (doc.querySelector("[data-company]")?.textContent || "").replace(/\s+/g, " ").trim();
  }
  function versionFromQuestion(question) {
    return question.match(/\bversion\s*[:#]?\s*([A-Za-z0-9._-]+)/i)?.[1] || "";
  }
  function isChecked(el) {
    if (el instanceof HTMLInputElement) {
      return el.checked;
    }
    return el.getAttribute("aria-checked") === "true";
  }
  function requiredConsentTargets(doc) {
    const nodes = Array.from(doc.querySelectorAll('input[type="checkbox"], [role="checkbox"]')).filter(visible7);
    const targets = [];
    for (const node of nodes) {
      const question = questionTextFor(doc, node) || textOf5(node.closest("label")) || node.getAttribute("aria-label") || "";
      const consentType = classifyConsent(question);
      if (!consentType) {
        continue;
      }
      const required = node instanceof HTMLInputElement && node.required || node.getAttribute("aria-required") === "true" || /\*/.test(question) || /consent|agree|privacy|terms/i.test(question);
      if (!required) {
        continue;
      }
      targets.push({
        element: node,
        question,
        consentType,
        employer: employerFromQuestion(question) || employerFromDocument(doc),
        policyVersion: versionFromQuestion(question),
        checked: isChecked(node)
      });
    }
    return targets;
  }
  function requiredConsentsSatisfied(doc) {
    const targets = requiredConsentTargets(doc);
    return targets.length > 0 && targets.every((target) => target.checked);
  }
  function recordSessionConsent(targets) {
    for (const target of targets) {
      if (!target.checked) {
        continue;
      }
      sessionAuthorized.add(consentKey(target.employer, target.consentType, target.policyVersion));
      sessionAuthorized.add(consentKey("", target.consentType, target.policyVersion));
      sessionAuthorized.add(consentKey(target.employer, target.consentType, ""));
      sessionAuthorized.add(consentKey("", target.consentType, ""));
    }
  }
  function sessionConsentAuthorized(consentType, employer = "", policyVersion = "") {
    return sessionAuthorized.has(consentKey(employer, consentType, policyVersion)) || sessionAuthorized.has(consentKey("", consentType, policyVersion)) || sessionAuthorized.has(consentKey(employer, consentType, "")) || sessionAuthorized.has(consentKey("", consentType, ""));
  }
  async function persistAuthorizedConsents(targets) {
    for (const target of targets) {
      if (!target.checked || !target.employer || !target.policyVersion || target.consentType === "other") {
        continue;
      }
      await backendJson("/v1/profile/consents", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          employer: target.employer,
          consent_type: target.consentType,
          policy_version: target.policyVersion,
          authorized: true,
          confirmed_read: true
        })
      }).catch(() => void 0);
    }
  }

  // src/automation/reviewAudit.ts
  function textOf6(el) {
    return (el?.textContent || "").replace(/\s+/g, " ").trim();
  }
  function norm2(value) {
    return value.replace(/\s+/g, " ").trim().toLowerCase();
  }
  function visible8(el) {
    let current = el;
    while (current) {
      const html = current;
      if (html.hidden || current.getAttribute("aria-hidden") === "true") {
        return false;
      }
      const style = typeof window !== "undefined" ? window.getComputedStyle(html) : null;
      if (style && (style.display === "none" || style.visibility === "hidden")) {
        return false;
      }
      current = current.parentElement;
    }
    return true;
  }
  function currentSection(doc) {
    return detectActiveStage(doc).label;
  }
  function fullReviewAudit(doc) {
    return Boolean(doc.querySelector('[data-review-audit="full"]')) || isFinalReviewPage(doc) && scanReviewPairs(doc).length > 0;
  }
  function scanReviewPairs(doc) {
    const pairs = [];
    const seen = /* @__PURE__ */ new Set();
    const add = (label, value, section) => {
      const cleanLabel = label.replace(/\s+/g, " ").trim();
      const cleanValue = value.replace(/\s+/g, " ").trim();
      if (!cleanLabel || !cleanValue) {
        return;
      }
      const key = `${cleanLabel.toLowerCase()}::${cleanValue.toLowerCase()}`;
      if (seen.has(key)) {
        return;
      }
      seen.add(key);
      pairs.push({ label: cleanLabel, value: cleanValue, section });
    };
    for (const row of Array.from(doc.querySelectorAll('[data-review-label], .review-row, [data-automation-id="formField"], dt')).filter(visible8)) {
      const section = textOf6(row.closest('[data-review-section], section, [data-automation-id*="review"]')?.querySelector("h2, h3, legend")) || currentSection(doc);
      if (row.tagName.toLowerCase() === "dt") {
        add(textOf6(row), textOf6(row.nextElementSibling), section);
        continue;
      }
      const label = row.getAttribute("data-review-label") || textOf6(row.querySelector('.review-label, [data-automation-id="formLabel"], label, dt'));
      const value = row.getAttribute("data-review-value") || textOf6(row.querySelector('.review-value, [data-automation-id="text"], dd, .value')) || textOf6(row).replace(label, "").trim();
      add(label, value, section);
    }
    for (const label of Array.from(doc.querySelectorAll('[data-automation-id="formLabel"], .review-label')).filter(visible8)) {
      const valueNode = label.parentElement?.querySelector('.review-value, [data-automation-id="text"], dd') || label.nextElementSibling;
      add(textOf6(label), textOf6(valueNode), currentSection(doc));
    }
    return pairs;
  }
  function findPair(pairs, patterns) {
    return pairs.find((pair) => patterns.some((pattern) => pattern.test(pair.label)));
  }
  function includesValue(displayed, expected) {
    const left = norm2(displayed);
    const right = norm2(expected);
    return Boolean(left && right && (left === right || left.includes(right) || right.includes(left)));
  }
  function monthYearTokens(value) {
    const text = norm2(value);
    const tokens = [text];
    const iso = text.match(/(\d{4})-(\d{2})/);
    if (iso) {
      tokens.push(`${iso[2]}/${iso[1]}`, `${iso[1]}-${iso[2]}`);
    }
    const slash = text.match(/(\d{1,2})\/(\d{4})/);
    if (slash?.[1] && slash[2]) {
      tokens.push(`${slash[1].padStart(2, "0")}/${slash[2]}`);
    }
    return tokens;
  }
  function datesMatch(displayed, expected) {
    const left = monthYearTokens(displayed);
    const right = monthYearTokens(expected);
    return left.some((item) => right.includes(item) || displayed.toLowerCase().includes(item));
  }
  function sourceLooksCorrect(displayed, expected) {
    const value = norm2(displayed);
    if (/career fair|job fair/.test(value)) {
      return false;
    }
    if (!expected) {
      return /career page|careers site|careers website|company website/.test(value);
    }
    return includesValue(displayed, expected) || /career page|careers site|careers website|company careers site/.test(value);
  }
  async function auditReviewPage(doc) {
    const pairs = scanReviewPairs(doc);
    const mismatches = [];
    let profile = {};
    try {
      profile = await backendJson("/v1/profile");
    } catch {
      return {
        pairs,
        mismatches: [
          {
            label: "Profile",
            displayed: "",
            expected: "",
            section: "Review",
            reason: "Verified profile could not be loaded for the review audit."
          }
        ],
        consentAuthorized: false
      };
    }
    const expect = (label, patterns, expected, section, compare) => {
      if (!expected) {
        return;
      }
      const pair = findPair(pairs, patterns);
      if (!pair) {
        if (fullReviewAudit(doc)) {
          mismatches.push({
            label,
            displayed: "",
            expected,
            section,
            reason: `${label} was not displayed on the Review page.`
          });
        }
        return;
      }
      const ok = compare ? compare(pair.value, expected) : includesValue(pair.value, expected);
      if (!ok) {
        mismatches.push({
          label,
          displayed: pair.value,
          expected,
          section,
          reason: `${label} shows "${pair.value}" instead of the verified value.`
        });
      }
    };
    expect("Legal given name", [/given name|first name|legal first/i], profile.personal?.first_name || "", "My Information");
    expect("Legal family name", [/family name|last name|surname/i], profile.personal?.last_name || "", "My Information");
    expect("Email", [/^email/i], profile.personal?.email || "", "My Information");
    expect(
      "Phone",
      [/phone|mobile/i],
      (profile.personal?.phone || "").replace(/\D/g, "").slice(-10),
      "My Information",
      (displayed, expected) => displayed.replace(/\D/g, "").includes(expected)
    );
    expect("Residential city", [/^city$|city of residence/i], profile.personal?.city || "", "My Information");
    expect("Previous employment", [/previously (worked|employed)|former employee/i], profile.application?.previously_worked_for_employer || "", "My Information");
    expect(
      "Application source",
      [/how did you hear|application source|source/i],
      profile.application?.preferred_job_source || "Company Careers Site",
      "My Information",
      sourceLooksCorrect
    );
    const job = profile.employment?.[0];
    if (job) {
      expect("Employment location", [/location|internship location|job location/i], job.location || "", "My Experience");
      expect("Employment start", [/^(from|start)/i], job.start_date || "", "My Experience", datesMatch);
      expect("Employment end", [/^(to|end)/i], job.end_date || "", "My Experience", datesMatch);
      expect(
        "Currently employed there",
        [/currently work|currently employed/i],
        job.currently_working ? "yes" : "no",
        "My Experience"
      );
      const description = job.preferred_description || job.responsibilities || job.resume_description || "";
      expect("Preferred role description", [/role description|responsibilities|job description/i], description, "My Experience");
      expect("Employer", [/company|employer/i], job.company || "", "My Experience");
    }
    const education = profile.education?.[0];
    if (education) {
      expect("Education", [/school|university|institution/i], education.institution || "", "My Experience");
      expect("Degree", [/^degree/i], education.degree || "", "My Experience", (displayed, expected) => {
        const left = norm2(displayed);
        const right = norm2(expected);
        return left.includes(right) || /b\.?\s*tech|bachelor of technology/.test(left);
      });
      expect("CGPA", [/cgpa|gpa/i], education.cgpa || "", "My Experience");
      expect("Graduation", [/graduation year|year of graduation|graduation date/i], education.graduation_year || education.end_date || "", "My Experience");
    }
    expect("Portfolio", [/portfolio|website|url/i], profile.links?.portfolio_url || profile.links?.personal_website || "", "My Experience");
    expect("LinkedIn", [/linkedin/i], profile.links?.linkedin_url || "", "My Experience");
    const resumePair = findPair(pairs, [/resume|cv|curriculum/i]);
    const body = textOf6(doc.body);
    if (fullReviewAudit(doc) && !resumePair && !/\.(pdf|docx?)\b/i.test(body)) {
      mismatches.push({
        label: "Uploaded CV",
        displayed: "",
        expected: "uploaded resume",
        section: "My Experience",
        reason: "Uploaded CV was not visible on the Review page."
      });
    }
    expect("Non-compete", [/non-compete|non-solicitation/i], profile.screening?.non_compete || "", "Application Questions");
    const indiaAuth = profile.screening?.work_authorization_by_country?.India || profile.screening?.work_authorization_by_country?.india || "";
    const indiaSponsor = profile.screening?.sponsorship_by_country?.India || profile.screening?.sponsorship_by_country?.india || "";
    expect("Work authorization", [/eligible to work|authorized to work/i], indiaAuth, "Application Questions");
    expect("Visa sponsorship", [/sponsorship/i], indiaSponsor, "Application Questions");
    const relatives = Object.values(profile.screening?.relatives_by_employer || {})[0] || "";
    expect("Relatives", [/relative|partner/i], relatives, "Application Questions");
    const privacy = findPair(pairs, [/privacy/i]);
    const terms = findPair(pairs, [/terms/i]);
    if (fullReviewAudit(doc) && privacy && /^(no|false|unchecked)$/i.test(privacy.value.trim())) {
      mismatches.push({
        label: "Privacy consent",
        displayed: privacy.value,
        expected: "authorized consent",
        section: "Voluntary Disclosures",
        reason: "Required privacy consent is not authorized on the Review page."
      });
    }
    if (fullReviewAudit(doc) && terms && /^(no|false|unchecked)$/i.test(terms.value.trim())) {
      mismatches.push({
        label: "Terms and conditions",
        displayed: terms.value,
        expected: "authorized consent",
        section: "Voluntary Disclosures",
        reason: "Required terms consent is not authorized on the Review page."
      });
    }
    const consents = profile.policy_consents || [];
    const privacyAuthorized = consents.some((item) => item.consent_type === "privacy" && item.authorized && item.confirmed_read) || sessionConsentAuthorized("privacy");
    const termsAuthorized = consents.some((item) => item.consent_type === "terms" && item.authorized && item.confirmed_read) || sessionConsentAuthorized("terms");
    const privacyNeeded = Boolean(privacy) || sessionConsentAuthorized("privacy");
    const termsNeeded = Boolean(terms) || sessionConsentAuthorized("terms");
    const consentRequired = privacyNeeded || termsNeeded || fullReviewAudit(doc);
    const consentAuthorized = (!privacyNeeded || privacyAuthorized) && (!termsNeeded || termsAuthorized) && (privacyNeeded || termsNeeded || privacyAuthorized || termsAuthorized || !fullReviewAudit(doc));
    if (consentRequired && !consentAuthorized) {
      mismatches.push({
        label: "Required consent",
        displayed: "",
        expected: "authorized consent",
        section: "Voluntary Disclosures",
        reason: "Required privacy or terms consent has not been explicitly authorized."
      });
    }
    return { pairs, mismatches, consentAuthorized };
  }
  function reviewPageReady(doc) {
    return isFinalReviewPage(doc);
  }

  // src/automation/completionGate.ts
  function evaluateReadyToSubmit(input) {
    if (!input.reviewActive) {
      return { ok: false, reason: "The final Review page is not active." };
    }
    if (!input.submitVisible) {
      return { ok: false, reason: "A visible Submit control is not present on the Review page." };
    }
    if (input.auditPairCount <= 0) {
      return { ok: false, reason: "The Review audit did not collect any displayed application values." };
    }
    if (input.mismatchCount > 0) {
      return { ok: false, reason: "The Review audit still has unresolved discrepancies." };
    }
    if (input.unresolvedRequired > 0) {
      return { ok: false, reason: "Required fields are still unanswered or invalid." };
    }
    if (!input.consentAuthorized) {
      return { ok: false, reason: "Required consent has not been explicitly authorized." };
    }
    if (!input.sessionId || input.verificationSessionId !== input.sessionId) {
      return { ok: false, reason: "Review verification does not belong to the current application session." };
    }
    return { ok: true, reason: "" };
  }

  // src/automation/controller.ts
  var MAX_LOOPS = 12;
  var MAX_PAGES = 16;
  var MAX_NAV_RETRIES = 2;
  var MAX_CORRECTIONS = 3;
  var READY_TO_SUBMIT_MESSAGE = "Application completed and verified.\nAutomatic submission is currently disabled.";
  var WATCH_DEBOUNCE_MS = 800;
  var status = { ...DEFAULT_AUTOMATION_STATUS };
  var paused = false;
  var stopped = false;
  var running = false;
  var completed = false;
  var suppressAutoStart = false;
  var pendingManualStart = false;
  var resumeAdvanceClicked = false;
  var sessionGeneration = 0;
  var navRetries = 0;
  var lastNavErrorSignature = "";
  var lastClickedStage = "";
  var correctionAttempts = 0;
  var watchTimer;
  var awaitingManualConsent = false;
  var verificationSessionId = "";
  var lastObservedStage = "";
  var lastDocumentId = "";
  var session = {
    sessionId: `sess_${Date.now()}`,
    cvId: "",
    submitted: false,
    loops: 0,
    pages: 0,
    lastSignature: ""
  };
  function currentDocumentId() {
    return `${location.origin}${location.pathname}`;
  }
  function resetVerification(reason) {
    verificationSessionId = "";
    session.lastSignature = "";
    correctionAttempts = 0;
    if (status.state === "READY_TO_SUBMIT") {
      setStatus({
        state: "IDLE",
        currentAction: "Previous verification was cleared",
        blockingReason: reason,
        progress: 0
      });
    }
  }
  function beginManualSession() {
    const previousState = status.state;
    session = {
      sessionId: `sess_${Date.now()}`,
      cvId: session.cvId,
      submitted: false,
      loops: 0,
      pages: 0,
      lastSignature: ""
    };
    completed = false;
    verificationSessionId = "";
    lastObservedStage = "";
    lastDocumentId = currentDocumentId();
    correctionAttempts = 0;
    navRetries = 0;
    lastNavErrorSignature = "";
    lastClickedStage = "";
    resumeAdvanceClicked = false;
    const stage = detectActiveStage(document);
    setStatus({
      paused: false,
      lastError: "",
      detectedFields: 0,
      completedFields: 0,
      workflowStage: stage.label || stage.kind,
      blockingReason: "",
      currentAction: "Starting automation...",
      progress: 0
    });
    recordStartDiagnostic({
      documentId: currentDocumentId(),
      sessionId: session.sessionId,
      previousState,
      newState: status.state,
      workflowStage: stage.label || stage.kind,
      evidence: stage.evidence,
      discoveredFields: 0,
      resolvedFields: 0,
      verifiedFields: 0,
      navigationDecision: "inspect-live-page",
      blockingReason: ""
    });
  }
  function syncStageObservation() {
    const stage = detectActiveStage(document);
    const documentId = currentDocumentId();
    const stageKey = `${stage.kind}:${stage.label}`;
    if (lastDocumentId && lastDocumentId !== documentId) {
      resetVerification("The application document changed.");
    }
    if (lastObservedStage && lastObservedStage !== stageKey) {
      resetVerification("The active application stage changed.");
    }
    lastDocumentId = documentId;
    lastObservedStage = stageKey;
    setStatus({ workflowStage: stage.label || stage.kind });
  }
  function setStatus(patch) {
    status = { ...status, ...patch };
    try {
      void chrome.runtime.sendMessage({ type: "AUTOMATION_STATUS", status });
    } catch {
    }
  }
  function getAutomationStatus() {
    return status;
  }
  function pauseAutomation() {
    paused = true;
    sessionGeneration += 1;
    setStatus({ state: "PAUSED", paused: true, currentAction: "Paused" });
  }
  function resumeAutomation() {
    paused = false;
    stopped = false;
    suppressAutoStart = false;
    pendingManualStart = true;
    setStatus({ paused: false, currentAction: "Resumed" });
    if (!running) {
      void startAutomation({ manual: true });
    }
  }
  function stopAutomation() {
    stopped = true;
    paused = false;
    running = false;
    suppressAutoStart = true;
    pendingManualStart = false;
    resumeAdvanceClicked = false;
    lastClickedStage = "";
    correctionAttempts = 0;
    sessionGeneration += 1;
    setStatus({ state: "IDLE", currentAction: "Stopped", paused: false });
  }
  function setPausedStatus(patch) {
    paused = true;
    pendingManualStart = false;
    sessionGeneration += 1;
    setStatus({ state: "PAUSED", paused: true, ...patch });
  }
  function sessionCancelled(generation) {
    return stopped || paused || generation !== sessionGeneration;
  }
  async function persist(state) {
    try {
      await backendJson("/v1/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: session.sessionId,
          origin: location.origin,
          state,
          payload: session
        })
      });
    } catch {
    }
  }
  async function waitIfPaused() {
    while (paused && !stopped) {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  function isResumeHoldStage(stage) {
    return stage === "WAITING_FOR_RESUME_UPLOAD" || stage === "RESUME_UPLOAD_IN_PROGRESS" || stage === "WAITING_FOR_PORTAL_RESUME_PROCESSING";
  }
  async function waitForApplicationForm(timeoutMs = FORM_READY_TIMEOUT_MS) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const workflow = detectWorkflowStage(document, location.href);
      if (workflow.workflowStage === "APPLICATION_FORM_READY" && workflow.detected) {
        return true;
      }
      if (workflow.workflowStage === "WAITING_FOR_PORTAL_RESUME_PROCESSING") {
        setStatus({
          state: "WAITING_FOR_PORTAL_RESUME_PROCESSING",
          currentAction: workflow.reason
        });
      }
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    return detectWorkflowStage(document, location.href).workflowStage === "APPLICATION_FORM_READY";
  }
  async function advanceAfterSuccessfulResumeUpload() {
    const workflow = detectWorkflowStage(document, location.href);
    if (workflow.workflowStage !== "RESUME_UPLOAD_SUCCEEDED") {
      return workflow.workflowStage === "APPLICATION_FORM_READY";
    }
    setStatus({
      state: "RESUME_UPLOAD_SUCCEEDED",
      currentAction: "Resume uploaded successfully. Continuing to the application form."
    });
    const next = findNextControl(document);
    if (!next) {
      setStatus({
        state: "RESUME_UPLOAD_SUCCEEDED",
        currentAction: "Resume uploaded successfully. Waiting for an enabled Next button."
      });
      return false;
    }
    if (!resumeAdvanceClicked) {
      if (stopped || paused) {
        return false;
      }
      setStatus({ state: "NAVIGATING", currentAction: "Opening the application form after resume upload" });
      clickControl(next);
      resumeAdvanceClicked = true;
    }
    return waitForApplicationForm();
  }
  async function waitForStageChange(previousStage, previousSignature, timeoutMs = 8e3) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const stage2 = activeApplicationStage(document);
      const nextSignature = signature(answerableFields());
      if (previousStage) {
        if (stage2 && stage2 !== previousStage) {
          return true;
        }
      } else if (nextSignature && nextSignature !== previousSignature) {
        return true;
      }
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    const stage = activeApplicationStage(document);
    return Boolean(stage && previousStage && stage !== previousStage);
  }
  function signature(fields) {
    return fields.map((field) => `${field.field_id}:${field.current_value}:${field.validation_status}`).join("|");
  }
  function answerableFields() {
    return scanDocument(document).filter((field) => field.field_type !== "file");
  }
  async function resolveFields(fields, job) {
    const payload = await backendJson("/v1/resolve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        fields: fields.map((field) => ({
          field_id: field.field_id,
          question_text: field.question_text,
          field_type: field.field_type,
          available_options: field.available_options,
          required: field.required,
          current_value: field.current_value,
          section_context: field.section_context,
          visibility: field.visibility,
          enabled: field.enabled,
          validation_status: field.validation_status,
          manual_edit: wasManuallyEdited(field.field_id)
        })),
        job_text: job.text,
        company_name: job.company,
        job_title: job.title,
        location: job.location || "",
        cv_id: session.cvId
      })
    });
    return payload.decisions;
  }
  async function recordHistory(statusValue, confirmation = "", errors = "") {
    const job = extractJobText(document, location.href);
    try {
      await backendJson("/v1/history", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          company_name: job.company,
          job_title: job.title,
          id: session.sessionId,
          job_url: location.href,
          platform: location.hostname,
          cv_identifier: session.cvId,
          status: statusValue,
          confirmation,
          errors
        })
      });
    } catch {
    }
  }
  async function startAutomation(options = {}) {
    if (running) {
      return;
    }
    if (options.manual) {
      stopped = false;
      paused = false;
      suppressAutoStart = false;
      pendingManualStart = true;
      beginManualSession();
      await authorizeOrigin(location.origin);
      if (requiredConsentsSatisfied(document)) {
        const targets = requiredConsentTargets(document);
        recordSessionConsent(targets);
        await persistAuthorizedConsents(targets);
        awaitingManualConsent = false;
      }
    }
    await runAutomationLoop({ manual: Boolean(options.manual) });
  }
  async function runAutomationLoop(options = {}) {
    if (running) {
      return;
    }
    if (completed && !options.manual) {
      return;
    }
    if (!options.manual && (stopped || paused || suppressAutoStart)) {
      return;
    }
    running = true;
    try {
      const generation = sessionGeneration;
      const prefs = await getAutomationPrefs();
      if (!options.manual && !prefs.automaticApplication) {
        setStatus({ state: "IDLE", currentAction: "Automatic application is disabled" });
        running = false;
        return;
      }
      if (!options.manual && !await isOriginAuthorized(location.origin)) {
        setStatus({
          state: "IDLE",
          currentAction: "Authorize this application with Start / Resume Application"
        });
        running = false;
        return;
      }
      try {
        await ensurePaired();
        const backend = await backendJson("/v1/status");
        setStatus({ backendConnected: true, modelAvailable: backend.model_available });
      } catch (error) {
        setStatus({
          state: "FAILED",
          backendConnected: false,
          lastError: error instanceof Error ? error.message : "Application API unavailable",
          currentAction: "Application API unavailable"
        });
        running = false;
        return;
      }
      const blocked = detectCaptchaOrMfa(document);
      if (blocked) {
        setPausedStatus({ currentAction: blocked, lastError: blocked });
        await recordHistory("PAUSED", "", blocked);
        running = false;
        return;
      }
      if (detectLoginWall(document)) {
        setStatus({ state: "WAITING_FOR_LOGIN", currentAction: "Waiting for manual login" });
        running = false;
        return;
      }
      const workflow = detectWorkflowStage(document, location.href);
      const startStage = detectActiveStage(document);
      recordStartDiagnostic({
        documentId: currentDocumentId(),
        sessionId: session.sessionId,
        previousState: status.state,
        newState: status.state,
        workflowStage: startStage.label || startStage.kind,
        evidence: startStage.evidence,
        discoveredFields: status.detectedFields,
        resolvedFields: 0,
        verifiedFields: status.completedFields,
        navigationDecision: options.manual ? "manual-start-inspect" : "auto-start-inspect",
        blockingReason: ""
      });
      setStatus({ workflowStage: startStage.label || startStage.kind });
      if (isResumeHoldStage(workflow.workflowStage)) {
        resetVerification("CV upload stage detected.");
        setStatus({
          state: workflow.workflowStage,
          currentAction: workflow.reason,
          workflowStage: startStage.label || "Autofill with Resume"
        });
        running = false;
        return;
      }
      if (workflow.workflowStage === "RESUME_UPLOAD_SUCCEEDED") {
        resetVerification("CV upload stage detected.");
        const advanced = await advanceAfterSuccessfulResumeUpload();
        if (!advanced) {
          running = false;
          return;
        }
      }
      let form = detectApplicationForm(document, location.href);
      if (!form.detected && (looksLikePendingApplication(document, location.href) || hasLoadingIndicator(document))) {
        setStatus({
          state: "WAITING_FOR_FORM_READY",
          currentAction: "Waiting for form",
          blockingReason: "The application form is still loading."
        });
        const ready = await waitForFormReady(document, {
          url: location.href,
          cancelled: () => stopped || paused || generation !== sessionGeneration
        });
        if (ready === "cancelled") {
          running = false;
          return;
        }
        form = detectApplicationForm(document, location.href);
      }
      if (!form.detected) {
        setStatus({
          state: looksLikePendingApplication(document, location.href) ? "WAITING_FOR_FORM_READY" : "IDLE",
          currentAction: form.reason,
          blockingReason: looksLikePendingApplication(document, location.href) ? "The application form is still loading." : ""
        });
        running = false;
        return;
      }
      setStatus({ state: "APPLICATION_FORM_READY", currentAction: "Application form is ready" });
      await backendJson("/v1/history/duplicate-check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ job_url: location.href, company_name: extractJobText(document, location.href).company, job_title: extractJobText(document, location.href).title })
      }).catch(() => ({ duplicate: null }));
      await recordHistory("IN_PROGRESS");
      for (let page = 0; page < MAX_PAGES && !stopped; page += 1) {
        session.pages = page;
        await waitIfPaused();
        if (sessionCancelled(generation) && stopped) {
          running = false;
          return;
        }
        if (paused) {
          running = false;
          return;
        }
        const currentWorkflow = detectWorkflowStage(document, location.href);
        if (isResumeHoldStage(currentWorkflow.workflowStage)) {
          resetVerification("CV upload stage detected.");
          setStatus({
            state: currentWorkflow.workflowStage,
            currentAction: currentWorkflow.reason
          });
          running = false;
          return;
        }
        if (currentWorkflow.workflowStage === "RESUME_UPLOAD_SUCCEEDED") {
          const advanced = await advanceAfterSuccessfulResumeUpload();
          if (!advanced) {
            running = false;
            return;
          }
        }
        const job = extractJobText(document, location.href);
        const stage = detectApplicationForm(document, location.href);
        syncStageObservation();
        const activeStage = detectActiveStage(document);
        setStatus({
          state: "AUTOMATION_ACTIVE",
          company: job.company,
          jobTitle: job.title,
          workflowStage: activeStage.label || activeStage.kind,
          currentAction: `Analyzing ${activeStage.label || stage.stage || "application form"}`
        });
        await persist("ANALYZING_JOB");
        let completedFields = 0;
        let resolvedCount = 0;
        for (let loop = 0; loop < MAX_LOOPS && !stopped; loop += 1) {
          session.loops = loop;
          await waitIfPaused();
          if (stopped || paused || generation !== sessionGeneration) {
            running = false;
            return;
          }
          syncStageObservation();
          if (reviewPageReady(document) || isReviewStage(document)) {
            break;
          }
          setStatus({ state: "SCANNING_FIELDS", currentAction: "Scanning application fields" });
          const experienceReady = await ensureMissingExperienceRecords(document);
          if (!experienceReady.ok) {
            setPausedStatus({
              currentAction: experienceReady.reason,
              lastError: experienceReady.reason,
              blockingReason: experienceReady.reason
            });
            running = false;
            return;
          }
          await ensurePortfolioWebsite(document);
          let fields = answerableFields();
          if (fields.length === 0 && !reviewPageReady(document) && !isReviewStage(document) && !isFormSettled(document)) {
            setStatus({
              state: "WAITING_FOR_FORM_READY",
              currentAction: "Waiting for form",
              blockingReason: "The application form is still loading."
            });
            const ready = await waitForFormReady(document, {
              url: location.href,
              cancelled: () => stopped || paused || generation !== sessionGeneration
            });
            if (ready === "cancelled") {
              running = false;
              return;
            }
            fields = answerableFields();
          }
          setStatus({ detectedFields: fields.length, progress: Math.min(90, 10 + page * 10 + loop * 5) });
          await persist("SCANNING_FIELDS");
          const liveStage = detectActiveStage(document);
          if (fields.length === 0 && !liveStage.reviewActive && isFormSettled(document)) {
            const reason = "No application fields were detected on an editable page after rescanning.";
            setStatus({
              state: "SCAN_FAILED",
              currentAction: reason,
              lastError: reason,
              blockingReason: reason,
              workflowStage: liveStage.label || liveStage.kind
            });
            recordStartDiagnostic({
              documentId: currentDocumentId(),
              sessionId: session.sessionId,
              previousState: "SCANNING_FIELDS",
              newState: "SCAN_FAILED",
              workflowStage: liveStage.label || liveStage.kind,
              evidence: liveStage.evidence,
              discoveredFields: 0,
              resolvedFields: 0,
              verifiedFields: 0,
              navigationDecision: "do-not-navigate",
              blockingReason: reason
            });
            running = false;
            return;
          }
          const sig = signature(fields);
          if (sig && sig === session.lastSignature && loop > 0) {
            break;
          }
          session.lastSignature = sig;
          setStatus({ state: "RESOLVING_ANSWERS", currentAction: "Resolving unanswered questions" });
          const decisions = await resolveFields(fields, job);
          resolvedCount = decisions.filter((item) => Boolean(item.predicted_answer)).length;
          const unresolvedRequired = decisions.filter((item) => {
            const field = fields.find((candidate) => candidate.field_id === item.field_id);
            return item.requires_user_input && !(field && hasMeaningfulValue(field.current_value));
          });
          setStatus({ state: "FILLING_FIELDS", currentAction: "Filling unanswered fields" });
          completedFields = 0;
          for (const field of fields) {
            if (stopped || paused || generation !== sessionGeneration) {
              running = false;
              return;
            }
            const decision = decisions.find((item) => item.field_id === field.field_id);
            const currentErrors = collectValidationErrors(document);
            const fieldInvalid = field.validation_status === "invalid" || errorMentionsField(currentErrors, field);
            const decisionWantsChange = Boolean(
              decision?.predicted_answer && decision.source !== "existing_value" && field.current_value.trim() !== decision.predicted_answer.trim()
            );
            if (decision?.validation_status !== "clear_optional" && hasMeaningfulValue(field.current_value) && fieldIsSatisfied(document, field) && !fieldInvalid && !decisionWantsChange) {
              completedFields += 1;
              setStatus({ completedFields });
              continue;
            }
            if (!decision) {
              continue;
            }
            const workingField = fieldInvalid ? { ...field, validation_status: "invalid" } : field;
            const filled = await fillField(document, workingField, decision);
            const el = findFieldElement(document, field);
            const verified = filled && fieldIsSatisfied(document, workingField, decision.predicted_answer || "");
            recordFieldDiagnostic({
              detectedQuestion: field.question_text,
              predictedCategory: decision.category,
              answerSource: decision.source,
              controlType: el ? detectControlKind(el) : field.field_type,
              interactionAction: decision.predicted_answer ? "fill" : "skip",
              verification: verified ? "successful" : "unsuccessful",
              failureReason: verified ? "" : decision.abstained ? "No verified answer was available" : "The website did not accept the selected value"
            });
            if (filled) {
              completedFields += 1;
              setStatus({ completedFields });
            }
          }
          await new Promise((resolve) => setTimeout(resolve, 250));
          setStatus({ completedFields, state: "VALIDATING_FIELDS", currentAction: "Validating fields" });
          const errors = blockingValidationErrors(document);
          const rescanned = answerableFields();
          const emptyRequired = rescanned.filter(
            (field) => (field.required || errorMentionsField(errors, field)) && (!hasMeaningfulValue(field.current_value) || !fieldIsSatisfied(document, field) || field.validation_status === "invalid")
          );
          const portfolioReady = await portfolioWebsiteSatisfied(document);
          if (errors.length === 0 && unresolvedRequired.length === 0 && emptyRequired.length === 0 && portfolioReady) {
            navRetries = 0;
            lastNavErrorSignature = "";
            break;
          }
          if (!portfolioReady) {
            await ensurePortfolioWebsite(document);
          }
          if (errors.length > 0 && loop >= 2) {
            setPausedStatus({
              currentAction: "Validation errors remain unresolved",
              lastError: errors.join("; ")
            });
            await recordHistory("PAUSED", "", errors.join("; "));
            running = false;
            return;
          }
          if (unresolvedRequired.length > 0 && loop >= 1) {
            const consentPause = requiredConsentTargets(document).some((target) => !target.checked);
            awaitingManualConsent = consentPause;
            setPausedStatus({
              currentAction: consentPause ? "Waiting for manual consent. Check the required terms to continue." : "Required question needs a verified answer",
              lastError: unresolvedRequired.map((item) => item.field_id).join(", "),
              blockingReason: consentPause ? "Employer terms have not been authorized. Check the required consent box to continue." : "A required question still needs a verified answer."
            });
            await recordHistory("PAUSED", "", consentPause ? "Waiting for manual consent" : "Unresolved required questions");
            running = false;
            return;
          }
          setStatus({ state: "RESOLVING_ERRORS", currentAction: "Resolving validation errors" });
        }
        const confirmation = detectConfirmation(document);
        if (confirmation.confirmed) {
          completed = true;
          setStatus({ state: "COMPLETED", currentAction: "Submission confirmed", progress: 100 });
          await recordHistory("SUBMITTED", confirmation.evidence);
          running = false;
          return;
        }
        if (reviewPageReady(document) || isReviewStage(document)) {
          setStatus({ state: "REVIEWING", currentAction: "Reviewing application", workflowStage: "Review" });
          const audit = await auditReviewPage(document);
          verificationSessionId = session.sessionId;
          if (audit.mismatches.length > 0) {
            if (correctionAttempts >= MAX_CORRECTIONS) {
              const reason = audit.mismatches.map((item) => `${item.section}: ${item.reason}`).join(" ");
              setStatus({
                state: "VALIDATION_FAILED",
                currentAction: "Review audit found unresolved inconsistencies",
                lastError: reason
              });
              setPausedStatus({
                currentAction: "Review audit found unresolved inconsistencies",
                lastError: reason
              });
              await recordHistory("PAUSED", "", reason);
              running = false;
              return;
            }
            correctionAttempts += 1;
            const first = audit.mismatches[0];
            setStatus({
              state: "CORRECTING",
              currentAction: `Correcting ${first?.label || "review mismatch"} in ${first?.section || "the originating section"}`,
              lastError: first?.reason || ""
            });
            const sectionControl = findSectionControl(document, first?.section || "") || findSectionControl(document, `Edit ${first?.section || ""}`) || findBackControl(document);
            if (!sectionControl) {
              setStatus({
                state: "VALIDATION_FAILED",
                currentAction: "Unable to return to the originating application section",
                lastError: first?.reason || "Review mismatch could not be corrected."
              });
              setPausedStatus({
                currentAction: "Unable to return to the originating application section",
                lastError: first?.reason || "Review mismatch could not be corrected."
              });
              running = false;
              return;
            }
            const beforeStage = activeApplicationStage(document);
            clickControl(sectionControl);
            await waitForStageChange(beforeStage, signature(answerableFields()));
            session.lastSignature = "";
            continue;
          }
          const submit2 = findSubmitControl(document);
          const ready = evaluateReadyToSubmit({
            reviewActive: reviewPageReady(document),
            submitVisible: Boolean(submit2),
            auditPairCount: audit.pairs.length,
            mismatchCount: audit.mismatches.length,
            unresolvedRequired: 0,
            consentAuthorized: audit.consentAuthorized,
            sessionId: session.sessionId,
            verificationSessionId
          });
          if (!prefs.automaticSubmission) {
            if (!ready.ok) {
              setPausedStatus({
                currentAction: ready.reason,
                lastError: ready.reason,
                blockingReason: ready.reason,
                workflowStage: detectActiveStage(document).label || detectActiveStage(document).kind
              });
              recordStartDiagnostic({
                documentId: currentDocumentId(),
                sessionId: session.sessionId,
                previousState: "REVIEWING",
                newState: "PAUSED",
                workflowStage: "Review",
                evidence: detectActiveStage(document).evidence,
                discoveredFields: status.detectedFields,
                resolvedFields: resolvedCount,
                verifiedFields: completedFields,
                navigationDecision: "hold-before-submit",
                blockingReason: ready.reason
              });
              running = false;
              return;
            }
            suppressAutoStart = true;
            pendingManualStart = false;
            setStatus({
              state: "READY_TO_SUBMIT",
              currentAction: READY_TO_SUBMIT_MESSAGE,
              progress: 100,
              blockingReason: "",
              workflowStage: "Review"
            });
            recordStartDiagnostic({
              documentId: currentDocumentId(),
              sessionId: session.sessionId,
              previousState: "REVIEWING",
              newState: "READY_TO_SUBMIT",
              workflowStage: "Review",
              evidence: detectActiveStage(document).evidence,
              discoveredFields: status.detectedFields,
              resolvedFields: resolvedCount,
              verifiedFields: completedFields,
              navigationDecision: "ready-to-submit",
              blockingReason: ""
            });
            running = false;
            return;
          }
          if (!ready.ok && audit.pairs.length > 0) {
            setPausedStatus({
              currentAction: ready.reason,
              lastError: ready.reason,
              blockingReason: ready.reason
            });
            running = false;
            return;
          }
          if (!submit2) {
            setPausedStatus({ currentAction: "Review passed, but no submit control was found" });
            running = false;
            return;
          }
          if (session.submitted) {
            setStatus({ state: "FAILED", currentAction: "Submission already attempted", lastError: "Duplicate submit prevented" });
            await recordHistory("UNCONFIRMED", "", "Duplicate submit prevented");
            running = false;
            return;
          }
          setStatus({ state: "SUBMITTING", currentAction: "Submitting application" });
          session.submitted = true;
          clickControl(submit2);
          await persist("SUBMITTING");
          await new Promise((resolve) => setTimeout(resolve, 800));
          setStatus({ state: "CONFIRMING", currentAction: "Verifying confirmation" });
          const after = detectConfirmation(document);
          if (after.confirmed) {
            completed = true;
            setStatus({ state: "COMPLETED", currentAction: "Submission confirmed", progress: 100 });
            await recordHistory("SUBMITTED", after.evidence);
          } else {
            setStatus({ state: "FAILED", currentAction: "Submission unconfirmed", lastError: "UNCONFIRMED" });
            await recordHistory("UNCONFIRMED", "", "Confirmation not detected");
          }
          running = false;
          return;
        }
        const submit = findSubmitControl(document);
        const next = findNextControl(document);
        if (submit && !next) {
          if (!prefs.automaticSubmission) {
            const reason = reviewPageReady(document) ? "Review verification is incomplete for the current session." : "The final Review page is not active.";
            setPausedStatus({
              currentAction: reason,
              lastError: reason,
              blockingReason: reason,
              workflowStage: detectActiveStage(document).label || detectActiveStage(document).kind
            });
            running = false;
            return;
          }
          if (session.submitted) {
            setStatus({ state: "FAILED", currentAction: "Submission already attempted", lastError: "Duplicate submit prevented" });
            await recordHistory("UNCONFIRMED", "", "Duplicate submit prevented");
            running = false;
            return;
          }
          setStatus({ state: "SUBMITTING", currentAction: "Submitting application" });
          session.submitted = true;
          clickControl(submit);
          await persist("SUBMITTING");
          await new Promise((resolve) => setTimeout(resolve, 800));
          setStatus({ state: "CONFIRMING", currentAction: "Verifying confirmation" });
          const after = detectConfirmation(document);
          if (after.confirmed) {
            completed = true;
            setStatus({ state: "COMPLETED", currentAction: "Submission confirmed", progress: 100 });
            await recordHistory("SUBMITTED", after.evidence);
          } else {
            setStatus({ state: "FAILED", currentAction: "Submission unconfirmed", lastError: "UNCONFIRMED" });
            await recordHistory("UNCONFIRMED", "", "Confirmation not detected");
          }
          running = false;
          return;
        }
        if (next) {
          const scannedBeforeNav = answerableFields();
          if (scannedBeforeNav.length === 0) {
            const reason = "Navigation was blocked because no application fields were detected.";
            setStatus({
              state: "SCAN_FAILED",
              currentAction: reason,
              lastError: reason,
              blockingReason: reason
            });
            running = false;
            return;
          }
          const navStage = detectWorkflowStage(document, location.href);
          if (navStage.workflowStage !== "APPLICATION_FORM_READY" && navStage.workflowStage !== "RESUME_UPLOAD_SUCCEEDED") {
            setStatus({
              state: navStage.workflowStage === "UNKNOWN" ? "PAUSED" : navStage.workflowStage,
              currentAction: navStage.reason
            });
            running = false;
            return;
          }
          if (pageLooksLikeExperience(document)) {
            const verifiedExperience = await verifyExperienceReconciliation(document);
            if (!verifiedExperience.ok) {
              setPausedStatus({
                currentAction: verifiedExperience.reason,
                lastError: verifiedExperience.reason,
                blockingReason: verifiedExperience.reason
              });
              running = false;
              return;
            }
          }
          if (requiredConsentTargets(document).some((target) => !target.checked)) {
            awaitingManualConsent = true;
            setPausedStatus({
              currentAction: "Waiting for manual consent. Check the required terms to continue.",
              lastError: "Required consent is unchecked.",
              blockingReason: "Employer terms have not been authorized. Check the required consent box to continue."
            });
            running = false;
            return;
          }
          if (requiredConsentsSatisfied(document)) {
            const targets = requiredConsentTargets(document);
            recordSessionConsent(targets);
            await persistAuthorizedConsents(targets);
            awaitingManualConsent = false;
          }
          const errors = blockingValidationErrors(document);
          if (requiredResumeMissing(document)) {
            setStatus({
              state: "WAITING_FOR_RESUME_UPLOAD",
              currentAction: "Waiting for CV",
              blockingReason: "A required Resume/CV attachment is missing."
            });
            running = false;
            return;
          }
          const pendingRequired = [
            ...answerableFields().filter(
              (field) => (field.required || errorMentionsField(errors, field)) && (!hasMeaningfulValue(field.current_value) || !fieldIsSatisfied(document, field) || field.validation_status === "invalid" || errorMentionsField(errors, field))
            ),
            ...scanDocument(document).filter(
              (field) => field.field_type === "file" && requiredResumeMissing(document) && field.required && !/additional attachment|optional attachment|cover letter/i.test(field.question_text) && !fieldIsSatisfied(document, field)
            )
          ];
          const errorSignature = [...pendingRequired.map((field) => field.question_text), ...errors].sort().join("|");
          const portfolioReady = await portfolioWebsiteSatisfied(document);
          if (pendingRequired.length > 0 || errors.length > 0 || !portfolioReady) {
            if (errorSignature && errorSignature === lastNavErrorSignature) {
              setPausedStatus({
                currentAction: "Stopped navigation until required fields are valid",
                lastError: [...pendingRequired.map((field) => field.question_text), ...errors, ...portfolioReady ? [] : ["Portfolio website"]].join(", ")
              });
              running = false;
              return;
            }
            lastNavErrorSignature = errorSignature;
            navRetries += 1;
            if (navRetries > MAX_NAV_RETRIES) {
              setPausedStatus({
                currentAction: "Stopped navigation until required fields are valid",
                lastError: [...pendingRequired.map((field) => field.question_text), ...errors, ...portfolioReady ? [] : ["Portfolio website"]].join(", ")
              });
              running = false;
              return;
            }
            setStatus({
              state: "RESOLVING_ERRORS",
              currentAction: "Resolving validation errors before navigation",
              lastError: errors.join("; ")
            });
            continue;
          }
          lastNavErrorSignature = "";
          if (stopped || paused || generation !== sessionGeneration) {
            running = false;
            return;
          }
          const stageBefore = activeApplicationStage(document);
          if (lastClickedStage && lastClickedStage === stageBefore) {
            setPausedStatus({
              currentAction: "Next was already clicked and the application stage did not change",
              lastError: stageBefore || "The current application page did not advance."
            });
            running = false;
            return;
          }
          setStatus({ state: "NAVIGATING", currentAction: "Navigating to next page" });
          const beforeNav = signature(answerableFields());
          clickControl(next);
          lastClickedStage = stageBefore;
          await persist("NAVIGATING");
          const changed = await waitForStageChange(stageBefore, beforeNav);
          session.lastSignature = "";
          if (!changed) {
            setPausedStatus({
              currentAction: "Next did not change the application stage",
              lastError: stageBefore || "The current application page did not advance."
            });
            running = false;
            return;
          }
          lastClickedStage = "";
          continue;
        }
        if (!isFormSettled(document) && (looksLikePendingApplication(document, location.href) || hasLoadingIndicator(document) || !isFormHydrated(document))) {
          setStatus({
            state: "WAITING_FOR_FORM_READY",
            currentAction: "Waiting for form",
            blockingReason: "Navigation controls are not ready yet."
          });
          const ready = await waitForFormReady(document, {
            url: location.href,
            cancelled: () => stopped || paused || generation !== sessionGeneration
          });
          if (ready === "cancelled") {
            running = false;
            return;
          }
          if (ready === "ready") {
            continue;
          }
        }
        setPausedStatus({ currentAction: "No next or submit control found" });
        running = false;
        return;
      }
      setStatus({ state: "FAILED", currentAction: "Exceeded page or loop limits", lastError: "Loop detection" });
      await recordHistory("FAILED", "", "Loop detection");
    } catch (error) {
      const detail = error instanceof Error ? error.message : "Unexpected automation error.";
      setStatus({
        state: "FAILED",
        currentAction: "Automation error",
        lastError: detail
      });
    } finally {
      running = false;
    }
  }
  async function maybeResumeAfterManualConsent() {
    if (!awaitingManualConsent || stopped || running) {
      return;
    }
    if (!requiredConsentsSatisfied(document)) {
      return;
    }
    const targets = requiredConsentTargets(document);
    recordSessionConsent(targets);
    await persistAuthorizedConsents(targets);
    awaitingManualConsent = false;
    paused = false;
    pendingManualStart = true;
    suppressAutoStart = false;
    setStatus({
      paused: false,
      currentAction: "Manual consent accepted. Resuming application.",
      blockingReason: ""
    });
    await startAutomation({ manual: true });
  }
  async function maybeAutoStart() {
    if (paused) {
      await maybeResumeAfterManualConsent();
      return;
    }
    if (running || stopped || completed || suppressAutoStart || isAutomationBusy()) {
      return;
    }
    if (detectLoginWall(document)) {
      setStatus({ state: "WAITING_FOR_LOGIN", currentAction: "Waiting for manual login" });
      return;
    }
    if (detectCaptchaOrMfa(document)) {
      await runAutomationLoop(pendingManualStart ? { manual: true } : {});
      return;
    }
    const workflow = detectWorkflowStage(document, location.href);
    if (isResumeHoldStage(workflow.workflowStage)) {
      setStatus({ state: workflow.workflowStage, currentAction: workflow.reason });
      return;
    }
    if (workflow.workflowStage === "RESUME_UPLOAD_SUCCEEDED") {
      if (pendingManualStart) {
        await runAutomationLoop({ manual: true });
        return;
      }
      const prefs2 = await getAutomationPrefs().catch(() => null);
      if (!prefs2?.automaticApplication) {
        setStatus({
          state: "RESUME_UPLOAD_SUCCEEDED",
          currentAction: "Resume uploaded successfully. Start / Resume Application to continue."
        });
        return;
      }
      if (!await isOriginAuthorized(location.origin)) {
        setStatus({
          state: "IDLE",
          currentAction: "Authorize this application with Start / Resume Application"
        });
        return;
      }
      await runAutomationLoop();
      return;
    }
    if (pendingManualStart) {
      await runAutomationLoop({ manual: true });
      return;
    }
    const prefs = await getAutomationPrefs().catch(() => null);
    if (!prefs?.automaticApplication) {
      return;
    }
    if (!await isOriginAuthorized(location.origin)) {
      setStatus({
        state: "IDLE",
        currentAction: "Authorize this application with Start / Resume Application"
      });
      return;
    }
    if (detectCaptchaOrMfa(document)) {
      await runAutomationLoop();
      return;
    }
    const form = detectApplicationForm(document, location.href);
    if (!form.detected) {
      if (looksLikePendingApplication(document, location.href) || hasLoadingIndicator(document)) {
        setStatus({
          state: "WAITING_FOR_FORM_READY",
          currentAction: "Waiting for form",
          blockingReason: "The application form is still loading."
        });
        await runAutomationLoop(pendingManualStart ? { manual: true } : {});
        return;
      }
      setStatus({ state: "IDLE", currentAction: form.reason });
      return;
    }
    await runAutomationLoop();
  }
  function watchApplicationForm() {
    installUserControlGuards(document);
    const schedule = () => {
      if (typeof window === "undefined" || typeof document === "undefined") {
        return;
      }
      if (watchTimer !== void 0) {
        window.clearTimeout(watchTimer);
      }
      watchTimer = window.setTimeout(() => {
        watchTimer = void 0;
        if (typeof window !== "undefined" && typeof document !== "undefined") {
          void maybeAutoStart();
        }
      }, WATCH_DEBOUNCE_MS);
    };
    schedule();
    window.addEventListener("popstate", schedule);
    window.addEventListener("hashchange", schedule);
    document.addEventListener(
      "change",
      () => {
        if (awaitingManualConsent) {
          void maybeResumeAfterManualConsent();
        }
      },
      true
    );
    const root = document.documentElement ?? document.body;
    if (root) {
      const observer = new MutationObserver(() => {
        schedule();
      });
      observer.observe(root, { childList: true, subtree: true, attributes: true });
    }
  }

  // src/content/content.ts
  var SPA_DEBOUNCE_MS = 300;
  var CONTENT_LOADED_AT = (/* @__PURE__ */ new Date()).toISOString();
  var lastReportedSignature = "";
  var debounceTimer;
  function getExtensionVersion() {
    try {
      return chrome.runtime.getManifest?.().version ?? "1.0.0";
    } catch {
      return "1.0.0";
    }
  }
  function getDetectionSignature(result) {
    return [
      result.platformId,
      String(result.isSupported),
      String(result.isApplicationPage),
      result.pageType,
      result.url,
      result.reason
    ].join("|");
  }
  function runDetection() {
    return detectPlatformInDocument(document, window.location.href);
  }
  function reportDetectionIfChanged() {
    const detection = runDetection();
    const signature2 = getDetectionSignature(detection);
    if (signature2 === lastReportedSignature) {
      return;
    }
    lastReportedSignature = signature2;
    try {
      void chrome.runtime.sendMessage({
        type: "PLATFORM_DETECTION_REPORT",
        detection
      }).catch(() => {
      });
    } catch {
    }
  }
  function scheduleDetectionCheck() {
    if (typeof window === "undefined" || typeof document === "undefined") {
      return;
    }
    if (debounceTimer !== void 0) {
      window.clearTimeout(debounceTimer);
    }
    debounceTimer = window.setTimeout(() => {
      debounceTimer = void 0;
      if (typeof window !== "undefined" && typeof document !== "undefined") {
        reportDetectionIfChanged();
      }
    }, SPA_DEBOUNCE_MS);
  }
  function initContentDetection() {
    reportDetectionIfChanged();
    window.addEventListener("popstate", scheduleDetectionCheck);
    window.addEventListener("hashchange", scheduleDetectionCheck);
    const root = document.documentElement ?? document.body;
    if (root) {
      const observer = new MutationObserver(() => {
        scheduleDetectionCheck();
      });
      observer.observe(root, { childList: true, subtree: true });
    }
  }
  chrome.runtime.onMessage.addListener(
    (message, sender, sendResponse) => {
      try {
        if (message.type === "PING") {
          sendResponse({
            ok: true,
            pong: {
              type: "PONG",
              version: getExtensionVersion(),
              loadedAt: CONTENT_LOADED_AT,
              url: window.location.href,
              state: getAutomationStatus().state
            }
          });
          return false;
        }
        if (message.type === "DETECT_PLATFORM") {
          const detection = runDetection();
          lastReportedSignature = getDetectionSignature(detection);
          sendResponse({ ok: true, detection });
          return false;
        }
        if (message.type === "EXECUTE_FIRST_NAME_AUTOFILL") {
          const result = autofillWorkdayFirstName(
            document,
            window.location.href,
            message.firstName
          );
          sendResponse({ ok: true, result });
          return false;
        }
        if (message.type === "EXECUTE_WORKDAY_FIELDS_AUTOFILL") {
          const batch = autofillWorkdayFields(
            document,
            window.location.href,
            message.values
          );
          sendResponse({ ok: true, batch });
          return false;
        }
        if (message.type === "GET_AUTOMATION_STATUS") {
          sendResponse({ ok: true, automation: getAutomationStatus() });
          return false;
        }
        if (message.type === "GET_SESSION_CORRECTIONS") {
          sendResponse({ ok: true, corrections: listSessionCorrections() });
          return false;
        }
        if (message.type === "PAUSE_AUTOMATION") {
          pauseAutomation();
          const automation = getAutomationStatus();
          sendResponse({
            ok: true,
            ack: {
              command: "PAUSE_AUTOMATION",
              accepted: true,
              message: "Automation paused.",
              ...sender.tab?.id !== void 0 ? { tabId: sender.tab.id } : {}
            },
            automation
          });
          return false;
        }
        if (message.type === "STOP_AUTOMATION") {
          stopAutomation();
          const automation = getAutomationStatus();
          sendResponse({
            ok: true,
            ack: {
              command: "STOP_AUTOMATION",
              accepted: true,
              message: "Automation stopped.",
              ...sender.tab?.id !== void 0 ? { tabId: sender.tab.id } : {}
            },
            automation
          });
          return false;
        }
        if (message.type === "START_AUTOMATION" || message.type === "RESUME_AUTOMATION") {
          const alreadyRunning = getAutomationStatus().state !== "IDLE" && getAutomationStatus().state !== "PAUSED" && getAutomationStatus().state !== "COMPLETED" && getAutomationStatus().state !== "FAILED" && getAutomationStatus().state !== "WAITING_FOR_LOGIN" && getAutomationStatus().state !== "WAITING_FOR_RESUME_UPLOAD" && getAutomationStatus().state !== "WAITING_FOR_PORTAL_RESUME_PROCESSING" && getAutomationStatus().state !== "WAITING_FOR_FORM_READY" && getAutomationStatus().state !== "READY_TO_SUBMIT" && getAutomationStatus().state !== "SCAN_FAILED" && getAutomationStatus().state !== "VALIDATION_FAILED" && getAutomationStatus().state !== "CORRECTING";
          if (message.type === "RESUME_AUTOMATION") {
            resumeAutomation();
          } else {
            void startAutomation({ manual: true }).catch((error) => {
              console.error("[katomation] startAutomation failed:", error);
            });
          }
          const automation = getAutomationStatus();
          sendResponse({
            ok: true,
            ack: {
              command: message.type,
              accepted: true,
              message: alreadyRunning ? "Automation is already active on this tab." : `${message.type === "RESUME_AUTOMATION" ? "Resume" : "Start"} accepted.`,
              ...sender.tab?.id !== void 0 ? { tabId: sender.tab.id } : {}
            },
            automation
          });
          return false;
        }
        return false;
      } catch (error) {
        const detail = error instanceof Error ? error.message : "Content script message error.";
        sendResponse({ ok: false, error: detail });
        return false;
      }
    }
  );
  var globalState = globalThis;
  if (!globalState.__katomationContentInitialized) {
    globalState.__katomationContentInitialized = true;
    initContentDetection();
    watchApplicationForm();
  }
})();
