// Onboarding script for JobToday Scraper Extension

const totalSteps = 5; // Reduced from 6 (removed backend URL step)
let currentStep = 1;

// Use shared config from popup.js - don't redeclare, just reference
// config is declared in popup.js, so we'll use that one

// Backend URL - get from environment variable or use default
// Set BACKEND_URL environment variable when deploying, or it defaults to localhost
const DEFAULT_BACKEND_URL = 'http://localhost:5001';

// Get backend URL from environment or use default
function getBackendUrl() {
    // Try to get from chrome.storage first (in case set manually)
    // Otherwise use default for local development
    // In production, this should be set via environment variable or manifest
    // For now, we'll use the default or get from storage
    return DEFAULT_BACKEND_URL;
}

// Initialize backend URL from environment or manifest
async function initBackendUrl() {
    try {
        // Check if stored in config
        const result = await chrome.storage.local.get(['config']);
        if (result.config && result.config.backendUrl) {
            return result.config.backendUrl;
        }
        
        // Try to get from manifest (if set)
        // Otherwise use default
        return getBackendUrl();
    } catch (error) {
        return getBackendUrl();
    }
}

// Initialize onboarding (called from popup.js when needed)
async function initOnboarding() {
    await loadExistingConfig();
    // Ensure backend URL is initialized
    if (!window.config) {
        window.config = {};
    }
    if (!window.config.backendUrl) {
        window.config.backendUrl = await initBackendUrl();
    }
    renderStepIndicator();
    updateStepVisibility();
    setupOnboardingEventListeners();
}

// Setup event listeners for all buttons
function setupOnboardingEventListeners() {
    // Step 1
    const step1Next = document.getElementById('step1Next');
    if (step1Next) step1Next.addEventListener('click', nextStep);
    
    // Step 2 (JobToday Credentials)
    const step2Back = document.getElementById('step2Back');
    const step2Test = document.getElementById('step2Test');
    const step2Next = document.getElementById('step2Next');
    if (step2Back) step2Back.addEventListener('click', prevStep);
    if (step2Test) step2Test.addEventListener('click', testCredentials);
    if (step2Next) step2Next.addEventListener('click', nextStep);
    
    // Step 3 (Job ID)
    const step3Back = document.getElementById('step3Back');
    const step3Test = document.getElementById('step3Test');
    const step3Next = document.getElementById('step3Next');
    if (step3Back) step3Back.addEventListener('click', prevStep);
    if (step3Test) step3Test.addEventListener('click', testJobId);
    if (step3Next) step3Next.addEventListener('click', nextStep);
    
    // Step 4 (Optional Integrations)
    const step4Back = document.getElementById('step4Back');
    const step4Next = document.getElementById('step4Next');
    if (step4Back) step4Back.addEventListener('click', prevStep);
    if (step4Next) step4Next.addEventListener('click', nextStep);
    
    // Step 5 (Ready/Save)
    const step5Back = document.getElementById('step5Back');
    const step5Save = document.getElementById('step5Save');
    if (step5Back) step5Back.addEventListener('click', prevStep);
    if (step5Save) step5Save.addEventListener('click', saveAndClose);
}

// Load existing config if available
async function loadExistingConfig() {
    try {
        const result = await chrome.storage.local.get(['config']);
        // Use window.config for shared access
        if (!window.config) {
            window.config = {};
        }
        if (result.config) {
            window.config = result.config;
            // Ensure backend URL is set from environment/default
            if (!window.config.backendUrl) {
                window.config.backendUrl = await initBackendUrl();
            }
            populateForm();
        } else {
            // Initialize with backend URL from environment
            window.config = {
                backendUrl: await initBackendUrl()
            };
        }
    } catch (error) {
        console.error('Error loading config:', error);
        // Initialize with backend URL from environment
        if (!window.config) {
            window.config = {};
        }
        window.config = {
            backendUrl: await initBackendUrl()
        };
    }
}

// Populate form with existing config
function populateForm() {
    // Use window.config to access the shared config
    const cfg = window.config || {};
    // Backend URL is automatically set from environment, no need to populate
    if (cfg.email) document.getElementById('email').value = cfg.email;
    if (cfg.password) document.getElementById('password').value = cfg.password;
    if (cfg.jobId) document.getElementById('jobId').value = cfg.jobId;
    if (cfg.airtablePat) document.getElementById('airtablePat').value = cfg.airtablePat;
    if (cfg.airtableBaseId) document.getElementById('airtableBaseId').value = cfg.airtableBaseId;
    if (cfg.airtableTableName) document.getElementById('airtableTableName').value = cfg.airtableTableName;
    if (cfg.n8nWebhookUrl) document.getElementById('n8nWebhookUrl').value = cfg.n8nWebhookUrl;
    if (cfg.openaiApiKey) document.getElementById('openaiApiKey').value = cfg.openaiApiKey;
}

// Render step indicator
function renderStepIndicator() {
    const indicator = document.getElementById('stepIndicator');
    indicator.innerHTML = '';
    for (let i = 1; i <= totalSteps; i++) {
        const dot = document.createElement('div');
        dot.className = 'step-dot';
        if (i < currentStep) dot.classList.add('completed');
        if (i === currentStep) dot.classList.add('active');
        indicator.appendChild(dot);
    }
}

// Update step visibility
function updateStepVisibility() {
    for (let i = 1; i <= totalSteps; i++) {
        const step = document.getElementById(`step${i}`);
        if (i === currentStep) {
            step.classList.add('active');
        } else {
            step.classList.remove('active');
        }
    }
    renderStepIndicator();
}

// Next step
function nextStep() {
    if (currentStep < totalSteps) {
        currentStep++;
        updateStepVisibility();
        
        // Update summary on last step
        if (currentStep === totalSteps) {
            updateSummary();
        }
    }
}

// Previous step
function prevStep() {
    if (currentStep > 1) {
        currentStep--;
        updateStepVisibility();
    }
}

// Test credentials
async function testCredentials() {
    const email = document.getElementById('email').value.trim();
    const password = document.getElementById('password').value.trim();
    const resultEl = document.getElementById('credentialsTestResult');
    const nextBtn = document.getElementById('step2Next');
    
    if (!email || !password) {
        showTestResult(resultEl, 'error', 'Please enter both email and password');
        return;
    }
    
    // Ensure backend URL is set
    if (!window.config) {
        window.config = {};
    }
    if (!window.config.backendUrl) {
        window.config.backendUrl = getBackendUrl();
    }
    
    showTestResult(resultEl, '', 'Testing login...');
    
    try {
        const response = await fetch(`${window.config.backendUrl}/api/validate-credentials`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email, password })
        });
        
        const data = await response.json();
        
        if (response.ok && data.valid) {
            showTestResult(resultEl, 'success', '✓ Login successful!');
            window.config.email = email;
            window.config.password = password;
            nextBtn.disabled = false;
        } else {
            showTestResult(resultEl, 'error', data.message || 'Login failed. Please check your credentials.');
            nextBtn.disabled = true;
        }
    } catch (error) {
        showTestResult(resultEl, 'error', 'Failed to test login. Please check if backend is running.');
        nextBtn.disabled = true;
    }
}

// Test job ID
async function testJobId() {
    const jobId = document.getElementById('jobId').value.trim();
    const resultEl = document.getElementById('jobIdTestResult');
    const nextBtn = document.getElementById('step3Next');
    
    if (!jobId) {
        showTestResult(resultEl, 'error', 'Please enter a Job ID');
        return;
    }
    
    // Ensure backend URL is set
    if (!window.config) {
        window.config = {};
    }
    if (!window.config.backendUrl) {
        window.config.backendUrl = getBackendUrl();
    }
    
    if (!window.config.email || !window.config.password) {
        showTestResult(resultEl, 'error', 'Please complete previous steps first');
        return;
    }
    
    showTestResult(resultEl, '', 'Verifying job...');
    
    try {
        const response = await fetch(`${window.config.backendUrl}/api/validate-job-id`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                job_id: jobId,
                email: window.config.email,
                password: window.config.password
            })
        });
        
        const data = await response.json();
        
        if (response.ok && data.valid) {
            showTestResult(resultEl, 'success', `✓ Job verified! Role: ${data.job_role || 'N/A'}`);
            window.config.jobId = jobId;
            nextBtn.disabled = false;
        } else {
            showTestResult(resultEl, 'error', data.message || 'Job ID not found. Please check and try again.');
            nextBtn.disabled = true;
        }
    } catch (error) {
        showTestResult(resultEl, 'error', 'Failed to verify job. Please check your connection.');
        nextBtn.disabled = true;
    }
}

// Show test result
function showTestResult(element, type, message) {
    element.className = `test-result ${type}`;
    element.textContent = message;
}

// Update summary
function updateSummary() {
    const cfg = window.config || {};
    const summary = document.getElementById('summaryContent');
    summary.innerHTML = `
        <strong>Job ID:</strong> ${cfg.jobId || 'Not set'}<br>
        <strong>Email:</strong> ${cfg.email || 'Not set'}<br>
        <strong>Airtable:</strong> ${cfg.airtablePat ? 'Configured' : 'Not configured'}<br>
        <strong>n8n:</strong> ${cfg.n8nWebhookUrl ? 'Configured' : 'Not configured'}<br>
        <strong>OpenAI:</strong> ${cfg.openaiApiKey ? 'Configured' : 'Not configured'}
    `;
}

// Save and close
async function saveAndClose() {
    // Ensure config object exists
    if (!window.config) {
        window.config = {};
    }
    
    // Collect all form data
    // Backend URL comes from environment/default, don't collect from form
    if (!window.config.backendUrl) {
        window.config.backendUrl = getBackendUrl();
    }
    window.config.email = document.getElementById('email').value.trim();
    window.config.password = document.getElementById('password').value.trim();
    window.config.jobId = document.getElementById('jobId').value.trim();
    window.config.airtablePat = document.getElementById('airtablePat').value.trim();
    window.config.airtableBaseId = document.getElementById('airtableBaseId').value.trim();
    window.config.airtableTableName = document.getElementById('airtableTableName').value.trim() || 'Candidates';
    window.config.n8nWebhookUrl = document.getElementById('n8nWebhookUrl').value.trim();
    window.config.openaiApiKey = document.getElementById('openaiApiKey').value.trim();
    
    // Save to storage
    try {
        await chrome.storage.local.set({ config: window.config });
        
        // Also save to backend
        if (window.config.backendUrl) {
            try {
                await fetch(`${window.config.backendUrl}/api/configure`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(window.config)
                });
            } catch (error) {
                console.error('Failed to save config to backend:', error);
            }
        }
        
        // Notify popup.js that onboarding is complete
        if (typeof window.onOnboardingComplete === 'function') {
            window.onOnboardingComplete();
        } else {
            // Fallback: reload the popup
            location.reload();
        }
    } catch (error) {
        alert('Failed to save configuration. Please try again.');
        console.error('Error saving config:', error);
    }
}

