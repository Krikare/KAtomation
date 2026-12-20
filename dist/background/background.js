"use strict";
(() => {
  // src/shared/constants.ts
  var STORAGE_KEYS = {
    USER_PROFILE: "katomation_user_profile",
    APPLICATION_ANSWERS: "katomation_application_answers"
  };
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
  var EMPLOYMENT_TYPE_LABELS = {
    full_time: "Full-time",
    part_time: "Part-time",
    internship: "Internship",
    contract: "Contract",
    freelance: "Freelance",
    other: "Other"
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
    const labelledBy = input.getAttribute?.("aria-labelledby");
    if (labelledBy && labelledBy.trim()) {
      const parts = labelledBy.trim().split(/\s+/).map((id) => doc.querySelector(`#${escapeSelectorAttr(id)}`)?.textContent?.trim() ?? "").filter((text) => text.length > 0);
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
    const currentValue = (lookup.element.value ?? "").trim();
    if (currentValue.length > 0) {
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
  function detectPlatformFromUrl(url) {
    const trimmedUrl = url.trim();
    if (!trimmedUrl) {
      return createUnsupportedDetectionResult("", "No page URL available for platform detection.");
    }
    for (const adapter of ATS_ADAPTERS) {
      const result = adapter.detectFromUrl(trimmedUrl);
      if (result.isSupported) {
        return result;
      }
    }
    return createUnsupportedDetectionResult(
      trimmedUrl,
      "This website is not a supported Workday or Greenhouse recruitment platform."
    );
  }

  // src/storage/profileStorage.ts
  function asString(value) {
    return typeof value === "string" ? value : "";
  }
  function generateId(prefix) {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return `${prefix}_${crypto.randomUUID()}`;
    }
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
  }
  function normalizePersonalInfo(rawPersonal, legacy) {
    const source = rawPersonal && typeof rawPersonal === "object" ? rawPersonal : {};
    return {
      firstName: asString(source.firstName ?? legacy.firstName),
      middleName: asString(source.middleName),
      lastName: asString(source.lastName ?? legacy.lastName),
      email: asString(source.email ?? legacy.email),
      phone: asString(source.phone ?? legacy.phone),
      address: asString(source.address),
      city: asString(source.city ?? legacy.location),
      state: asString(source.state),
      country: asString(source.country),
      postalCode: asString(source.postalCode)
    };
  }
  function normalizeLinks(rawLinks, legacy) {
    const source = rawLinks && typeof rawLinks === "object" ? rawLinks : {};
    return {
      linkedinUrl: asString(source.linkedinUrl ?? legacy.linkedinUrl),
      githubUrl: asString(source.githubUrl ?? legacy.githubUrl),
      portfolioUrl: asString(source.portfolioUrl ?? legacy.portfolioUrl)
    };
  }
  function normalizeEducationRecord(raw) {
    if (!raw || typeof raw !== "object") {
      return null;
    }
    const item = raw;
    return {
      id: asString(item.id) || generateId("edu"),
      institution: asString(item.institution),
      degree: asString(item.degree),
      specialization: asString(item.specialization),
      startYear: asString(item.startYear),
      graduationYear: asString(item.graduationYear),
      graduationStatus: asString(item.graduationStatus),
      cgpa: asString(item.cgpa)
    };
  }
  function normalizeEmploymentType(value) {
    if (typeof value === "string" && value in EMPLOYMENT_TYPE_LABELS) {
      return value;
    }
    return "";
  }
  function normalizeEmploymentRecord(raw) {
    if (!raw || typeof raw !== "object") {
      return null;
    }
    const item = raw;
    const currentlyWorking = Boolean(item.currentlyWorking);
    return {
      id: asString(item.id) || generateId("emp"),
      company: asString(item.company),
      jobTitle: asString(item.jobTitle),
      employmentType: normalizeEmploymentType(item.employmentType),
      startDate: asString(item.startDate),
      endDate: currentlyWorking ? "" : asString(item.endDate),
      currentlyWorking,
      responsibilities: asString(item.responsibilities),
      resumeDescription: asString(item.resumeDescription),
      preferredDescription: asString(item.preferredDescription),
      location: asString(item.location)
    };
  }
  function normalizeWorkAuthorization(value) {
    if (value === "yes" || value === "no" || value === "prefer_not_to_say") {
      return value;
    }
    return "";
  }
  function normalizeSponsorship(value) {
    if (value === "no" || value === "yes" || value === "prefer_not_to_say") {
      return value;
    }
    return "";
  }
  function normalizeUserProfile(raw) {
    if (!raw || typeof raw !== "object") {
      return {
        ...DEFAULT_USER_PROFILE,
        personal: { ...DEFAULT_PERSONAL_INFO },
        education: [],
        employment: [],
        links: { ...DEFAULT_PROFESSIONAL_LINKS }
      };
    }
    const record = raw;
    const legacy = record;
    const education = Array.isArray(record.education) ? record.education.map(normalizeEducationRecord).filter((item) => item !== null) : [];
    const employment = Array.isArray(record.employment) ? record.employment.map(normalizeEmploymentRecord).filter((item) => item !== null) : [];
    const normalized = {
      personal: normalizePersonalInfo(record.personal, legacy),
      education,
      employment,
      links: normalizeLinks(record.links, legacy),
      workAuthorized: normalizeWorkAuthorization(record.workAuthorized),
      sponsorshipRequired: normalizeSponsorship(record.sponsorshipRequired)
    };
    if (typeof record.updatedAt === "string" && record.updatedAt.length > 0) {
      normalized.updatedAt = record.updatedAt;
    }
    return normalized;
  }
  function formatStorageError(action, error) {
    const detail = error instanceof Error ? error.message : String(error);
    return new Error(`Storage error while ${action}: ${detail}`);
  }
  async function getWorkdayBasicProfileValues() {
    try {
      const result = await chrome.storage.local.get(STORAGE_KEYS.USER_PROFILE);
      const raw = result[STORAGE_KEYS.USER_PROFILE];
      if (!raw || typeof raw !== "object") {
        return {
          ok: false,
          status: "missing_profile",
          message: "No saved profile found. Open Settings to add your profile details."
        };
      }
      const profile = normalizeUserProfile(raw);
      return {
        ok: true,
        values: {
          firstName: profile.personal.firstName.trim(),
          lastName: profile.personal.lastName.trim(),
          email: profile.personal.email.trim()
        }
      };
    } catch (error) {
      return {
        ok: false,
        status: "storage_error",
        message: formatStorageError("loading profile values", error).message
      };
    }
  }
  async function getSavedFirstName() {
    try {
      const result = await chrome.storage.local.get(STORAGE_KEYS.USER_PROFILE);
      const raw = result[STORAGE_KEYS.USER_PROFILE];
      if (!raw || typeof raw !== "object") {
        return {
          ok: false,
          status: "missing_profile",
          message: "No saved profile found. Open Settings to add your First Name."
        };
      }
      const profile = normalizeUserProfile(raw);
      const firstName = profile.personal.firstName.trim();
      if (!firstName) {
        return {
          ok: false,
          status: "missing_first_name",
          message: "First Name is missing from your profile."
        };
      }
      return { ok: true, firstName };
    } catch (error) {
      return {
        ok: false,
        status: "storage_error",
        message: formatStorageError("loading First Name", error).message
      };
    }
  }
  async function getUserProfile() {
    try {
      const result = await chrome.storage.local.get(STORAGE_KEYS.USER_PROFILE);
      return normalizeUserProfile(result[STORAGE_KEYS.USER_PROFILE]);
    } catch (error) {
      throw formatStorageError("loading user profile", error);
    }
  }

  // src/shared/backend.ts
  var BACKEND_BASE = "http://127.0.0.1:8765";
  var TOKEN_STORAGE_KEY = "katomation_backend_token";
  var AUTHORIZED_ORIGINS_KEY = "katomation_authorized_origins";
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
  function isAllowedBackendPath(path) {
    return path.startsWith("/v1/") && !path.includes("://") && !path.includes("..");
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
  async function executeBackendRequest(message) {
    const requestId = message.requestId || createRequestId();
    const method = (message.method || "GET").toUpperCase();
    if (!isAllowedBackendPath(message.path)) {
      logStage("background_fetch_finish", {
        requestId,
        path: message.path,
        status: 0,
        error: "Rejected backend path"
      });
      return {
        ok: false,
        requestId,
        status: 0,
        body: "",
        error: "Rejected backend path"
      };
    }
    try {
      const token = await getBackendToken();
      const headers = new Headers(message.headers);
      headers.set("Authorization", `Bearer ${token}`);
      if (!headers.has("Accept")) {
        headers.set("Accept", "application/json");
      }
      logStage("background_fetch_start", {
        requestId,
        path: message.path,
        method,
        context: "service_worker"
      });
      const requestInit = { method, headers };
      if (typeof message.body === "string") {
        requestInit.body = message.body;
      }
      const response = await fetch(`${BACKEND_BASE}${message.path}`, requestInit);
      const body = await response.text();
      logStage("background_fetch_finish", {
        requestId,
        path: message.path,
        status: response.status
      });
      return {
        ok: response.ok,
        requestId,
        status: response.status,
        body
      };
    } catch (error) {
      const detail = error instanceof Error ? error.message : "Application API request failed";
      logStage("background_fetch_finish", {
        requestId,
        path: message.path,
        status: 0,
        error: detail
      });
      return {
        ok: false,
        requestId,
        status: 0,
        body: "",
        error: detail
      };
    }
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
  async function isOriginAuthorized(origin) {
    if (isLoopbackOrigin(origin) || isKnownApplicationHost(origin)) {
      return true;
    }
    const authorized = await getAuthorizedOrigins();
    return authorized.includes(origin);
  }

  // src/background/background.ts
  var RESTRICTED_URL_PREFIXES = [
    "chrome://",
    "chrome-extension://",
    "edge://",
    "about:",
    "view-source:",
    "devtools://",
    "https://chromewebstore.google.com",
    "https://chrome.google.com/webstore"
  ];
  var tabDetectionCache = /* @__PURE__ */ new Map();
  var tabInjectionInFlight = /* @__PURE__ */ new Map();
  function isRestrictedUrl(url) {
    const lower = url.toLowerCase();
    return RESTRICTED_URL_PREFIXES.some((prefix) => lower.startsWith(prefix));
  }
  async function pairAndMigrate() {
    await pairWithBackend();
    const profile = await getUserProfile();
    await backendJson("/v1/profile/migrate-extension", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(profile)
    });
  }
  async function pairWithRetry(attempts = 8) {
    let lastError;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      try {
        return await pairWithBackend();
      } catch (error) {
        lastError = error;
        await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
      }
    }
    throw lastError instanceof Error ? lastError : new Error("Unable to pair with the local KAtomation backend.");
  }
  chrome.runtime.onInstalled.addListener(async () => {
    const existing = await chrome.storage.local.get([
      STORAGE_KEYS.USER_PROFILE,
      STORAGE_KEYS.APPLICATION_ANSWERS
    ]);
    if (!existing[STORAGE_KEYS.USER_PROFILE]) {
      await chrome.storage.local.set({
        [STORAGE_KEYS.USER_PROFILE]: { ...DEFAULT_USER_PROFILE }
      });
    }
    if (!existing[STORAGE_KEYS.APPLICATION_ANSWERS]) {
      await chrome.storage.local.set({
        [STORAGE_KEYS.APPLICATION_ANSWERS]: []
      });
    }
    try {
      await pairAndMigrate();
    } catch {
    }
  });
  chrome.runtime.onStartup.addListener(() => {
    void pairWithRetry().catch(() => {
    });
  });
  void pairWithRetry().catch(() => {
  });
  chrome.tabs.onRemoved.addListener((tabId) => {
    tabDetectionCache.delete(tabId);
  });
  chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
    if (changeInfo.url) {
      tabDetectionCache.delete(tabId);
    }
  });
  async function getActiveTab() {
    const normalLastFocused = await chrome.tabs.query({
      active: true,
      lastFocusedWindow: true,
      windowType: "normal"
    });
    const candidate = normalLastFocused[0] ?? (await chrome.tabs.query({ active: true, currentWindow: true, windowType: "normal" }))[0] ?? (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0] ?? (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
    if (candidate && (!candidate.url || !candidate.url.toLowerCase().startsWith("chrome-extension://"))) {
      return candidate;
    }
    const allActive = await chrome.tabs.query({ active: true, windowType: "normal" });
    const webTab = allActive.find(
      (tab) => !tab.url || !tab.url.toLowerCase().startsWith("chrome-extension://")
    );
    return webTab ?? candidate;
  }
  function getExtensionVersion() {
    try {
      return chrome.runtime.getManifest?.().version ?? "1.0.0";
    } catch {
      return "1.0.0";
    }
  }
  function formatErrorMessage(error, fallback) {
    if (error instanceof Error && error.message.trim()) {
      return error.message.trim();
    }
    if (typeof error === "string" && error.trim()) {
      return error.trim();
    }
    return fallback;
  }
  async function pingTab(tab) {
    const tabId = tab.id;
    const tabUrl = tab.url ?? "";
    if (tabId === void 0) {
      return { connected: false, url: tabUrl, error: "Active tab has no numeric tabId." };
    }
    if (tabUrl && isRestrictedUrl(tabUrl)) {
      return {
        connected: false,
        tabId,
        url: tabUrl,
        error: `Restricted page (${tabUrl.split("/")[0]}). Navigate to a job application tab.`
      };
    }
    try {
      const response = await chrome.tabs.sendMessage(tabId, {
        type: "PING"
      });
      if (chrome.runtime?.lastError?.message) {
        return {
          connected: false,
          tabId,
          url: tabUrl,
          error: chrome.runtime.lastError.message
        };
      }
      if (response?.ok && "pong" in response) {
        const expectedVersion = getExtensionVersion();
        if (response.pong.version !== expectedVersion) {
          return {
            connected: false,
            tabId,
            url: response.pong.url || tabUrl,
            version: response.pong.version,
            loadedAt: response.pong.loadedAt,
            state: response.pong.state,
            error: `Stale content script build in tab (loaded v${response.pong.version}, extension v${expectedVersion}). Refresh the page.`
          };
        }
        return {
          connected: true,
          tabId,
          url: response.pong.url || tabUrl,
          version: response.pong.version,
          loadedAt: response.pong.loadedAt,
          state: response.pong.state
        };
      }
      return {
        connected: false,
        tabId,
        url: tabUrl,
        error: "Content script returned an invalid PING response."
      };
    } catch (error) {
      return {
        connected: false,
        tabId,
        url: tabUrl,
        error: formatErrorMessage(error, "Could not reach content script in active tab.")
      };
    }
  }
  async function isAuthorizedTabUrl(rawUrl) {
    if (!rawUrl || isRestrictedUrl(rawUrl) || !/^https?:\/\//i.test(rawUrl)) {
      return false;
    }
    try {
      const origin = new URL(rawUrl).origin;
      return await isOriginAuthorized(origin);
    } catch {
      return false;
    }
  }
  async function injectContentScriptOnce(tabId) {
    const existing = tabInjectionInFlight.get(tabId);
    if (existing) {
      return existing;
    }
    const job = (async () => {
      await chrome.scripting.executeScript({
        target: { tabId },
        files: ["content/content.js"]
      });
    })().finally(() => {
      tabInjectionInFlight.delete(tabId);
    });
    tabInjectionInFlight.set(tabId, job);
    return job;
  }
  async function checkActiveTabConnection() {
    const tab = await getActiveTab();
    if (!tab || tab.id === void 0) {
      return {
        ok: true,
        connection: { connected: false, error: "No active browser tab found." }
      };
    }
    const connection = await pingTab(tab);
    return { ok: true, connection };
  }
  async function forwardTabAutomationCommand(message) {
    const tab = await getActiveTab();
    if (!tab || tab.id === void 0) {
      return {
        ok: false,
        error: "No active browser tab found.",
        connection: { connected: false, error: "No active browser tab found." }
      };
    }
    const initialUrl = tab.url ?? "";
    if (initialUrl && isRestrictedUrl(initialUrl)) {
      const err = `Restricted page (${initialUrl.split("/")[0]}). Switch to an application tab.`;
      return {
        ok: false,
        error: err,
        connection: { connected: false, tabId: tab.id, url: initialUrl, error: err }
      };
    }
    const isControlCommand = message.type === "START_AUTOMATION" || message.type === "RESUME_AUTOMATION" || message.type === "PAUSE_AUTOMATION" || message.type === "STOP_AUTOMATION";
    if (isControlCommand && initialUrl && !await isAuthorizedTabUrl(initialUrl)) {
      const err = `Active tab (${new URL(initialUrl).hostname}) is not an authorized application page.`;
      return {
        ok: false,
        error: err,
        connection: { connected: false, tabId: tab.id, url: initialUrl, error: err }
      };
    }
    let connection = await pingTab(tab);
    const canRecoverByInjection = !connection.connected && isControlCommand && (!initialUrl || /^https?:\/\//i.test(initialUrl));
    if (canRecoverByInjection && typeof chrome.scripting?.executeScript === "function") {
      try {
        await injectContentScriptOnce(tab.id);
        connection = await pingTab(tab);
      } catch (injectError) {
        const detail = formatErrorMessage(injectError, "Failed to inject content script into active tab.");
        return {
          ok: false,
          error: `Content script unreachable on tab ${tab.id}${initialUrl ? ` (${initialUrl})` : ""}: ${detail}`,
          connection: { ...connection, error: detail }
        };
      }
    }
    if (!connection.connected) {
      const detail = connection.error || "Content script is not connected to the active tab.";
      return {
        ok: false,
        error: `Tab ${tab.id} disconnected: ${detail}`,
        connection
      };
    }
    const resolvedUrl = connection.url || initialUrl;
    if (isControlCommand && resolvedUrl && !await isAuthorizedTabUrl(resolvedUrl)) {
      const err = `Active tab (${new URL(resolvedUrl).hostname}) is not an authorized application page.`;
      return {
        ok: false,
        error: err,
        connection: { ...connection, connected: false, error: err }
      };
    }
    try {
      const response = await chrome.tabs.sendMessage(tab.id, message);
      if (chrome.runtime?.lastError?.message) {
        const detail = chrome.runtime.lastError.message;
        return {
          ok: false,
          error: detail,
          connection: { ...connection, connected: false, error: detail }
        };
      }
      if (!response) {
        return {
          ok: false,
          error: `No acknowledgement from content script on tab ${tab.id} for ${message.type}.`,
          connection: { ...connection, connected: false, error: "No response from content script." }
        };
      }
      if (!response.ok) {
        return {
          ok: false,
          error: "error" in response ? response.error : `Command ${message.type} rejected.`,
          connection
        };
      }
      if (isControlCommand && (!("ack" in response) || !response.ack?.accepted)) {
        return {
          ok: false,
          error: `Command ${message.type} did not return a valid acknowledgement from tab ${tab.id}.`,
          connection
        };
      }
      if ("automation" in response) {
        return {
          ...response,
          connection
        };
      }
      return {
        ok: false,
        error: `Unexpected response payload from content script for ${message.type}.`,
        connection
      };
    } catch (error) {
      const detail = formatErrorMessage(error, `Failed to deliver ${message.type} to tab ${tab.id}.`);
      return {
        ok: false,
        error: detail,
        connection: { ...connection, connected: false, error: detail }
      };
    }
  }
  async function resolveActiveTabPlatform() {
    const activeTab = await getActiveTab();
    if (!activeTab || activeTab.id === void 0) {
      return {
        ok: true,
        detection: createUnsupportedDetectionResult("", "No active browser tab found.")
      };
    }
    const tabUrl = activeTab.url ?? "";
    if (tabUrl && isRestrictedUrl(tabUrl)) {
      return {
        ok: true,
        detection: createUnsupportedDetectionResult(
          tabUrl,
          "Restricted browser page. ATS detection is not available on Chrome internal or Web Store pages."
        )
      };
    }
    try {
      const response = await chrome.tabs.sendMessage(activeTab.id, {
        type: "DETECT_PLATFORM"
      });
      if (response?.ok && "detection" in response) {
        tabDetectionCache.set(activeTab.id, response.detection);
        return response;
      }
    } catch {
    }
    const cached = tabDetectionCache.get(activeTab.id);
    if (cached && (!tabUrl || cached.url === tabUrl)) {
      return { ok: true, detection: cached };
    }
    if (tabUrl) {
      const urlDetection = detectPlatformFromUrl(tabUrl);
      tabDetectionCache.set(activeTab.id, urlDetection);
      return { ok: true, detection: urlDetection };
    }
    return {
      ok: true,
      detection: createUnsupportedDetectionResult(
        "",
        "Page URL is unavailable for this tab. Navigate to a supported recruitment page."
      )
    };
  }
  function autofillResultResponse(result) {
    return { ok: true, result };
  }
  function createBatchForAllFields(status, message) {
    const fields = [
      { field: "firstName", label: "First Name" },
      { field: "lastName", label: "Last Name" },
      { field: "email", label: "Email" }
    ];
    return {
      ok: false,
      results: fields.map(({ field, label }) => ({
        ok: false,
        status,
        field,
        label,
        message
      }))
    };
  }
  function autofillBatchResponse(batch) {
    return { ok: true, batch };
  }
  async function handleWorkdayFieldsAutofill() {
    const activeTab = await getActiveTab();
    if (!activeTab || activeTab.id === void 0) {
      return autofillBatchResponse(createBatchForAllFields("failed", "No active browser tab found."));
    }
    const platformStatus = await resolveActiveTabPlatform();
    if (!platformStatus.ok || !("detection" in platformStatus)) {
      return autofillBatchResponse(
        createBatchForAllFields("failed", "Unable to verify current page platform.")
      );
    }
    const { detection } = platformStatus;
    if (detection.platformId !== "workday" || !detection.isSupported || !detection.isApplicationPage) {
      return autofillBatchResponse(
        createBatchForAllFields("unsupported_page", "Unsupported page.")
      );
    }
    const profileLookup = await getWorkdayBasicProfileValues();
    if (!profileLookup.ok) {
      const labelMessage = profileLookup.status === "missing_profile" ? "Missing from profile." : profileLookup.message;
      return autofillBatchResponse(
        createBatchForAllFields(profileLookup.status, labelMessage)
      );
    }
    try {
      const response = await chrome.tabs.sendMessage(activeTab.id, {
        type: "EXECUTE_WORKDAY_FIELDS_AUTOFILL",
        values: profileLookup.values
      });
      if (response?.ok && "batch" in response) {
        return response;
      }
      return autofillBatchResponse(createBatchForAllFields("failed", "Autofill failed."));
    } catch {
      return autofillBatchResponse(
        createBatchForAllFields("failed", "Autofill failed. Reload the Workday tab and try again.")
      );
    }
  }
  async function handleWorkdayFirstNameAutofill() {
    const activeTab = await getActiveTab();
    if (!activeTab || activeTab.id === void 0) {
      return autofillResultResponse({
        ok: false,
        status: "failed",
        field: "firstName",
        message: "No active browser tab found."
      });
    }
    const platformStatus = await resolveActiveTabPlatform();
    if (!platformStatus.ok || !("detection" in platformStatus)) {
      return autofillResultResponse({
        ok: false,
        status: "failed",
        field: "firstName",
        message: "Unable to verify current page platform."
      });
    }
    const { detection } = platformStatus;
    if (detection.platformId !== "workday" || !detection.isSupported || !detection.isApplicationPage) {
      return autofillResultResponse({
        ok: false,
        status: "unsupported_page",
        field: "firstName",
        message: "Autofill is only supported on Workday application pages."
      });
    }
    const firstNameLookup = await getSavedFirstName();
    if (!firstNameLookup.ok) {
      return autofillResultResponse({
        ok: false,
        status: firstNameLookup.status,
        field: "firstName",
        message: firstNameLookup.message
      });
    }
    try {
      const response = await chrome.tabs.sendMessage(activeTab.id, {
        type: "EXECUTE_FIRST_NAME_AUTOFILL",
        firstName: firstNameLookup.firstName
      });
      if (response?.ok && "result" in response) {
        return response;
      }
      return autofillResultResponse({
        ok: false,
        status: "failed",
        field: "firstName",
        message: "Autofill failed."
      });
    } catch {
      return autofillResultResponse({
        ok: false,
        status: "failed",
        field: "firstName",
        message: "Autofill failed. Reload the Workday tab and try again."
      });
    }
  }
  chrome.runtime.onMessage.addListener(
    (message, sender, sendResponse) => {
      if (message.type === "PLATFORM_DETECTION_REPORT") {
        if (sender.tab?.id !== void 0) {
          tabDetectionCache.set(sender.tab.id, message.detection);
        }
        sendResponse({ ok: true, detection: message.detection });
        return false;
      }
      if (message.type === "GET_PLATFORM_STATUS") {
        void resolveActiveTabPlatform().then(sendResponse).catch((error) => {
          const messageText = error instanceof Error ? error.message : "Unable to detect platform";
          sendResponse({ ok: false, error: messageText });
        });
        return true;
      }
      if (message.type === "AUTOFILL_WORKDAY_FIRST_NAME") {
        void handleWorkdayFirstNameAutofill().then(sendResponse).catch((error) => {
          const messageText = error instanceof Error ? error.message : "Autofill failed.";
          sendResponse(
            autofillResultResponse({
              ok: false,
              status: "failed",
              field: "firstName",
              message: messageText
            })
          );
        });
        return true;
      }
      if (message.type === "AUTOFILL_WORKDAY_FIELDS") {
        void handleWorkdayFieldsAutofill().then(sendResponse).catch((error) => {
          const messageText = error instanceof Error ? error.message : "Autofill failed.";
          sendResponse(autofillBatchResponse(createBatchForAllFields("failed", messageText)));
        });
        return true;
      }
      if (message.type === "AUTOMATION_STATUS") {
        sendResponse({ ok: true, automation: message.status });
        return false;
      }
      if (message.type === "BACKEND_REQUEST") {
        void executeBackendRequest(message).then((result) => sendResponse(result)).catch((error) => {
          sendResponse({
            ok: false,
            requestId: message.requestId,
            status: 0,
            body: "",
            error: error instanceof Error ? error.message : "Application API request failed"
          });
        });
        return true;
      }
      if (message.type === "ENSURE_PAIRED") {
        void pairWithRetry().then((token) => sendResponse({ ok: true, token })).catch((error) => {
          sendResponse({
            ok: false,
            error: error instanceof Error ? error.message : "Unable to pair with the local backend"
          });
        });
        return true;
      }
      if (message.type === "GET_BACKEND_STATUS") {
        void backendJson("/v1/status").then((backend) => sendResponse({ ok: true, backend })).catch((error) => {
          sendResponse({
            ok: false,
            error: error instanceof Error ? error.message : "Backend unavailable"
          });
        });
        return true;
      }
      if (message.type === "GET_HISTORY") {
        void backendJson("/v1/history").then((history) => sendResponse({ ok: true, history })).catch((error) => {
          sendResponse({
            ok: false,
            error: error instanceof Error ? error.message : "History unavailable"
          });
        });
        return true;
      }
      if (message.type === "CHECK_TAB_CONNECTION") {
        void checkActiveTabConnection().then(sendResponse).catch((error) => {
          const messageText = formatErrorMessage(error, "Failed to check active tab connection.");
          sendResponse({
            ok: false,
            error: messageText,
            connection: { connected: false, error: messageText }
          });
        });
        return true;
      }
      if (message.type === "GET_AUTOMATION_STATUS" || message.type === "GET_SESSION_CORRECTIONS" || message.type === "PAUSE_AUTOMATION" || message.type === "STOP_AUTOMATION" || message.type === "START_AUTOMATION" || message.type === "RESUME_AUTOMATION") {
        void forwardTabAutomationCommand(message).then(sendResponse).catch((error) => {
          const messageText = formatErrorMessage(error, "Unable to reach the application tab");
          sendResponse({
            ok: false,
            error: messageText,
            connection: { connected: false, error: messageText }
          });
        });
        return true;
      }
      return false;
    }
  );
})();
