"""
JobToday Scraper with n8n Cloud Webhook Integration and OpenAI Chat Summary
Sends results directly to n8n Cloud after scraping and generates conversation summaries
"""
import asyncio
import json
import csv
from datetime import datetime
from playwright.async_api import async_playwright, TimeoutError as PlaywrightTimeout
import os
from dotenv import load_dotenv
import requests

load_dotenv()

class JobTodayWebhookScraper:
    def __init__(self):
        self.email = os.getenv('JOBTODAY_EMAIL')
        self.password = os.getenv('JOBTODAY_PASSWORD')
        if not self.email or not self.password:
            raise ValueError("JOBTODAY_EMAIL and JOBTODAY_PASSWORD must be set in the .env file")
            
        self.job_id = "p3j9ox" 
        self.base_url = "https://web.jobtoday.com"
        self.candidates = []
        self.processed_names = set()
        self.playwright = None
        self.browser = None
        self.job_role = None
        
        # NEW: Dictionary to track retry attempts for each candidate
        self.candidate_retry_attempts = {}
        
        # Airtable setup
        self.airtable_token = os.getenv('AIRTABLE_PAT')
        self.airtable_base_id = os.getenv('AIRTABLE_BASE_ID')
        self.airtable_table_name = os.getenv('AIRTABLE_TABLE_NAME', 'Candidates')
        self.airtable_api_url = f"https://api.airtable.com/v0/{self.airtable_base_id}/{self.airtable_table_name}"
        
        # n8n Cloud Webhook URL
        self.n8n_webhook_url = os.getenv('N8N_WEBHOOK_URL')
        
        # OpenAI API setup
        self.openai_api_key = os.getenv('OPENAI_API_KEY')
        
        if not self.airtable_token or not self.airtable_base_id:
            print("⚠ Airtable credentials not fully configured")
        else:
            print("✓ Airtable configured")
            
        if not self.n8n_webhook_url:
            print("⚠ N8N_WEBHOOK_URL not set - webhook notifications disabled")
        else:
            print("✓ n8n webhook configured")
        
        if not self.openai_api_key:
            print("⚠ OPENAI_API_KEY not set - chat summaries will be disabled")
        else:
            print("✓ OpenAI API configured")
        
    async def initialize_browser(self, headless=True):
        self.playwright = await async_playwright().start()
        self.browser = await self.playwright.chromium.launch(headless=headless, args=["--start-maximized"])
        self.context = await self.browser.new_context(no_viewport=True)
        await self.context.grant_permissions(['geolocation'], origin=self.base_url)
        self.page = await self.context.new_page()
        print("✓ Browser initialized")
        
    async def login(self):
        try:
            print("→ Navigating to JobToday to log in...")
            await self.page.goto(f"{self.base_url}/auth/login", wait_until='domcontentloaded', timeout=120000)
            
            # Wait a bit for any redirects or dynamic content
            await asyncio.sleep(3)
            
            # Check if already logged in by looking for multiple indicators
            post_login_selectors = [
                '[data-testid="tabs-my_jobs"]',
                'a[href="/jobs"]',
                'button:has-text("Post a job")',
                '[data-testid="sidebar"]'
            ]
            
            # Try to find any post-login element
            already_logged_in = False
            for selector in post_login_selectors:
                try:
                    element = await self.page.wait_for_selector(selector, timeout=15000, state='attached')
                    if element:
                        # Check if element is actually visible in viewport
                        is_visible = await element.is_visible()
                        if is_visible:
                            print("✓ Already logged in (found visible post-login element).")
                            already_logged_in = True
                            break
                except:
                    continue
            
            if already_logged_in:
                return True
                
            print("→ Not logged in. Proceeding with login...")
            
            # Wait for login form
            try:
                await self.page.wait_for_selector('input[type="email"]', timeout=30000, state='visible')
            except:
                # Maybe we're already logged in but elements were hidden
                current_url = self.page.url
                if '/auth/login' not in current_url:
                    print("✓ Already logged in (redirected away from login page).")
                    return True
                raise Exception("Login form not found")
            
            # Fill in credentials
            email_input = self.page.locator('input[type="email"]')
            password_input = self.page.locator('input[type="password"]')
            
            await email_input.wait_for(state='visible', timeout=90000)
            print("→ Filling in email...")
            await email_input.fill(self.email)  # Use fill instead of type for speed
            await asyncio.sleep(1)
            
            print("→ Filling in password...")
            await password_input.fill(self.password)
            await asyncio.sleep(1)
            
            print("→ Clicking submit button...")
            submit_button = self.page.locator('button[type="submit"]')
            await submit_button.click()
            
            # Wait for navigation after login
            print("→ Waiting for login to complete...")
            
            # Wait for URL to change (indicates successful login)
            try:
                await self.page.wait_for_url(lambda url: '/auth/login' not in url, timeout=90000)
                print("   ✓ URL changed, login appears successful")
            except:
                print("   ⚠ URL didn't change, checking for other indicators...")
            
            # Wait for any post-login element with a longer timeout
            await asyncio.sleep(5)  # Give the page time to fully load
            
            # Check multiple ways to confirm login
            login_confirmed = False
            
            # Method 1: Check URL
            if '/auth/login' not in self.page.url:
                print("   ✓ Redirected away from login page")
                login_confirmed = True
            
            # Method 2: Check for post-login elements (visible or not)
            if not login_confirmed:
                for selector in post_login_selectors:
                    try:
                        count = await self.page.locator(selector).count()
                        if count > 0:
                            print(f"   ✓ Found post-login element: {selector}")
                            login_confirmed = True
                            break
                    except:
                        continue
            
            # Method 3: Check if login form is gone
            if not login_confirmed:
                login_form_count = await self.page.locator('input[type="email"]').count()
                if login_form_count == 0:
                    print("   ✓ Login form disappeared")
                    login_confirmed = True
            
            if login_confirmed:
                print("✓ Login successful")
                await asyncio.sleep(3)  # Give extra time for any post-login redirects
                return True
            else:
                raise Exception("Could not confirm successful login")
            
        except Exception as e:
            print(f"✗ Login failed: {e}")
            await self.page.screenshot(path='debug_login_failed.png', full_page=True)
            return False
        

    async def login_with_retry(self, max_attempts=3):
        """Try to login with retries"""
        for attempt in range(1, max_attempts + 1):
            print(f"\n→ Login attempt {attempt}/{max_attempts}")
            
            success = await self.login()
            if success:
                return True
            
            if attempt < max_attempts:
                print(f"   Waiting 10 seconds before retry...")
                await asyncio.sleep(10)
        
        return False
    
    async def save_session(self, filename='session.json'):
        """Save browser session/cookies"""
        try:
            cookies = await self.context.cookies()
            storage = await self.context.storage_state()
            
            session_data = {
                'cookies': cookies,
                'storage': storage
            }
            
            with open(filename, 'w') as f:
                json.dump(session_data, f)
            print(f"✓ Session saved to {filename}")
        except Exception as e:
            print(f"⚠ Could not save session: {e}")

    async def load_session(self, filename='session.json'):
        """Load browser session/cookies"""
        try:
            if not os.path.exists(filename):
                return False
            
            with open(filename, 'r') as f:
                session_data = json.load(f)
            
            await self.context.add_cookies(session_data['cookies'])
            print(f"✓ Session loaded from {filename}")
            return True
        except Exception as e:
            print(f"⚠ Could not load session: {e}")
            return False
        
    async def scrape_job_role(self):
        try:
            print("\n→ Scraping job role...")
            main_job_url = f"{self.base_url}/jobs/{self.job_id}"
            await self.page.goto(main_job_url, wait_until='domcontentloaded', timeout=150000)
            await asyncio.sleep(5)
            
            role_selector = 'div.bg-white.rounded-b-xl div.text-black.font-bold.mb-1'
            await self.page.wait_for_selector(role_selector, timeout=60000)
            
            role_element = self.page.locator(role_selector).first
            self.job_role = await role_element.inner_text()
            
            print(f"   ✓ Job role scraped: {self.job_role}")
            return self.job_role
            
        except Exception as e:
            print(f"   ⚠ Could not scrape job role: {e}")
            self.job_role = f"Job {self.job_id}"
            print(f"   → Using default role: {self.job_role}")
            return self.job_role
        
    async def dismiss_popups(self):
        """Dismiss any popups that might interfere with scraping"""
        try:
            popup_handlers = [
                { 'selector': 'div:text-is("Not now")', 'action': 'click', 'name': '"Not now" button on help popup' },
                { 'selector': 'button:has-text("Got it")', 'action': 'click', 'name': 'Contact Limit popup' },
                { 'selector': 'button[aria-label="Close"]', 'action': 'click', 'name': 'Close button' },
                { 'selector': '[role="dialog"]', 'action': 'escape', 'name': 'Dialog (Escape key)' },
                { 'selector': '[id^=intercom-container], .intercom-lightweight-app, .intercom-messenger-frame', 'action': 'remove', 'name': 'Intercom widget' }
            ]
            
            for handler in popup_handlers:
                try:
                    elements = self.page.locator(handler['selector'])
                    if await elements.count() > 0:
                        if handler['action'] == 'click':
                            for i in range(await elements.count()):
                                try:
                                    await elements.nth(i).click(timeout=5000, force=True)
                                    print(f"      ✓ Dismissed {handler['name']}")
                                    await asyncio.sleep(0.5)
                                except: pass
                        elif handler['action'] == 'escape':
                            try:
                                await self.page.keyboard.press('Escape')
                                print(f"      ✓ Pressed Escape to close {handler['name']}")
                                await asyncio.sleep(0.5)
                            except: pass
                        elif handler['action'] == 'remove':
                            await self.page.evaluate(f'document.querySelectorAll("{handler["selector"]}").forEach(el => el.remove())')
                            print(f"      ✓ Removed {handler['name']}")
                except: pass
        except Exception as e:
            print(f"      ! Error dismissing popups: {str(e).splitlines()[0]}")

    async def scrape_chat_history(self):
        """Scrapes the full chat history from the messenger page, capturing both sides of the conversation."""
        print("      → Scraping chat history...")
        chat_log = []

        try:
            chat_container_selector = 'div._container_i9fq9_12'
            await self.page.wait_for_selector(chat_container_selector, timeout=30000)
            
            all_blocks = self.page.locator(f'{chat_container_selector} > div')
            count = await all_blocks.count()

            for i in range(count):
                block = all_blocks.nth(i)
                entry = ""
                block_class = await block.get_attribute('class') or ""

                if 'r-1awozwy' in block_class and 'r-5oul0u' in block_class:
                    date_locator = block.locator('div.r-1rbol0d')
                    if await date_locator.count() > 0:
                        date_text = await date_locator.first.inner_text(timeout=500)
                        if any(day in date_text for day in ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN']):
                            entry = f"\n--- {date_text.strip()} ---"
                            if entry and entry not in chat_log: chat_log.append(entry)
                            continue
                
                if 'r-88pszg' in block_class:
                    time_locator = block.locator('div[class*="r-a5pmau"], div[style*="margin-right: 12px;"]')
                    time = await time_locator.first.inner_text() if await time_locator.count() > 0 else ""
                    
                    msg_text_locator = block.locator('div.text-white.break-word')
                    if await msg_text_locator.count() > 0:
                        msg = await msg_text_locator.first.inner_text()
                        if msg: entry = f"[{time}] Recruiter: {msg.strip()}"
                    elif await block.locator('div[class*="r-3hmvjm"]').count() > 0:
                         system_msg = await block.locator('div[class*="r-3hmvjm"]').first.inner_text()
                         entry = f"[{time}] System: {' '.join(system_msg.split())}"
                    
                    if entry and entry not in chat_log: chat_log.append(entry)
                    continue

                if 'r-1jkjb' in block_class:
                    if await block.locator('div[class*="r-6koalj"]').count() > 0:
                        continue

                    time_locator = block.locator('div[class*="r-1b7u577"]')
                    time = await time_locator.first.inner_text() if await time_locator.count() > 0 else ""
                    
                    msg_text_locator = block.locator('div.break-word[style*="white-space: pre-wrap;"]')
                    file_locator = block.locator('div[class*="r-1iln25a"]')
                    applied_locator = block.locator('div[class*="r-1gjx2kl"]')

                    if await msg_text_locator.count() > 0:
                        texts = await msg_text_locator.all_inner_texts()
                        msg = "\n".join(t.strip() for t in texts if t.strip())
                        if msg: entry = f"[{time}] Candidate: {msg}"
                    elif await file_locator.count() > 0:
                        file_name = await file_locator.first.inner_text()
                        entry = f"[{time}] Candidate: [Sent File: {file_name.strip()}]"
                    elif await applied_locator.count() > 0:
                        system_msg = await applied_locator.first.inner_text()
                        entry = f"[{time}] System: {' '.join(system_msg.split())}"
                    
                    if entry and entry not in chat_log:
                        chat_log.append(entry)
                    continue

        except Exception as e:
            return "Error scraping chat history."

        if not chat_log:
            return "No chat messages found."

        final_log = "\n".join(chat_log).replace('\n\n\n', '\n\n')
        print(f"      ✓ Scraped {len(chat_log)} chat entries.")
        return final_log

    def generate_chat_summary(self, chat_history):
        """Generate a summary of the chat conversation using OpenAI API"""
        if not self.openai_api_key:
            print("      ⚠ OpenAI API key not configured, skipping summary generation")
            return "N/A"
        
        # Skip if no chat history or no meaningful conversation
        if not chat_history or chat_history == "N/A" or chat_history == "No chat messages found." or chat_history == "Error scraping chat history.":
            print("      → No chat history to summarize")
            return "N/A"
        
        try:
            print("      → Generating conversation summary with OpenAI...")
            
            headers = {
                'Authorization': f'Bearer {self.openai_api_key}',
                'Content-Type': 'application/json'
            }
            
            payload = {
                'model': 'gpt-4o-mini',
                'messages': [
                    {
                        'role': 'system',
                        'content': 'You are a helpful assistant that summarizes job application conversations. Provide a concise summary highlighting key points such as: candidate interest level, availability discussed, qualifications mentioned, questions asked, and next steps agreed upon. Keep the summary under 150 words.'
                    },
                    {
                        'role': 'user',
                        'content': f'Please summarize this conversation between a recruiter and a job candidate:\n\n{chat_history}'
                    }
                ],
                'temperature': 0.3,
                'max_tokens': 300
            }
            
            response = requests.post(
                'https://api.openai.com/v1/chat/completions',
                headers=headers,
                json=payload,
                timeout=45
            )
            
            if response.status_code == 200:
                result = response.json()
                summary = result['choices'][0]['message']['content'].strip()
                print(f"      ✓ Summary generated successfully ({len(summary)} characters)")
                return summary
            else:
                print(f"      ✗ OpenAI API error: {response.status_code} - {response.text}")
                return "Error generating summary"
                
        except Exception as e:
            print(f"      ✗ Error generating chat summary: {str(e).splitlines()[0]}")
            return "Error generating summary"

    async def scrape_section(self, section_name):
        section_url = f"{self.base_url}/jobs/{self.job_id}/{section_name}"
        print(f"\n→ Processing section: {section_url}")
        
        await self.page.goto(section_url, wait_until='domcontentloaded', timeout=120000)
        list_container_selector = 'div.col-span-1.overflow-y-auto'
        await self.page.wait_for_selector(list_container_selector, timeout=90000)
        candidate_button_selector = f'button:has(img[alt$="\'s avatar"])'
        await asyncio.sleep(5)
        total_candidates_in_section = await self.page.locator(candidate_button_selector).count()

        if total_candidates_in_section == 0:
            print(f"   ! No candidates found in the '{section_name}' section.")
            return

        print(f"   ✓ Found {total_candidates_in_section} candidates.")

        # --- MODIFIED: Converted to a while loop to control candidate progression manually ---
        i = 0
        while i < total_candidates_in_section:
            candidate_name = f"Candidate {i+1}"
            try:
                await self.page.wait_for_selector(candidate_button_selector, timeout=90000)
                candidate_button = self.page.locator(candidate_button_selector).nth(i)
                candidate_name = await candidate_button.locator('.font-bold').first.inner_text(timeout=30000)

                if candidate_name in self.processed_names:
                    print(f"--- Skipping {i+1}/{total_candidates_in_section}: {candidate_name} (already processed) ---")
                    i += 1  # Move to the next candidate
                    continue

                # --- Retry Logic ---
                max_retries = 1  # 1 initial attempt + 1 retry = 2 total attempts
                attempt_count = self.candidate_retry_attempts.get(candidate_name, 0)
                
                if attempt_count > max_retries:
                    print(f"--- Max retries reached for {candidate_name}. Skipping. ---")
                    self.processed_names.add(candidate_name)
                    i += 1
                    continue
                
                self.candidate_retry_attempts[candidate_name] = attempt_count + 1

                if attempt_count > 0:
                    print(f"\n--- RELOADING AND RETRYING {i+1}/{total_candidates_in_section}: {candidate_name} (Attempt {attempt_count + 1}) ---")
                else:
                    print(f"--- Processing {i+1}/{total_candidates_in_section}: {candidate_name} ---")

                # --- Scraping Process ---
                application_date = "N/A"
                try:
                    application_date_locator = candidate_button.locator('p:has-text("Applied on")')
                    if await application_date_locator.count() > 0:
                        application_date = await application_date_locator.inner_text()
                except Exception:
                    pass

                await candidate_button.click()
                
                profile_view_selector = 'button:has-text("Chat with")'
                print("   → Waiting for profile details to load...")
                await self.page.wait_for_selector(profile_view_selector, timeout=90000)
                print("   ✓ Profile details loaded.")

                await self.dismiss_popups()
                await asyncio.sleep(2)

                details = await self.scrape_candidate_details(self.page.url, application_date)
                
                # --- Validation and Progression Logic ---
                phone = details.get('phone', 'N/A')
                is_phone_valid = phone and phone != "N/A" and '…' not in phone and len(phone) >= 9

                if is_phone_valid:
                    print(f"   ✓ Phone number successfully scraped for {candidate_name}.")
                    self.candidates.append(details)
                    self.processed_names.add(candidate_name)
                    print(f"   + Scraped: {details.get('name', 'N/A')}")
                    i += 1  # SUCCESS: Move to the next candidate
                else:
                    print(f"   ✗ Phone scraping failed for {candidate_name}. The script will now reload the list and retry this candidate.")
                    # By NOT incrementing 'i', the loop will re-process the same candidate after the 'finally' block navigates back.
            
            except Exception as e:
                print(f"   ✗ A critical error occurred on candidate {i+1} ({candidate_name}): {str(e).splitlines()[0]}")
                if not self.page.is_closed():
                    await self.page.screenshot(path=f'debug_profile_error_{candidate_name.replace(" ", "_")}.png', full_page=True)
                print("   → Moving to the next candidate to avoid getting stuck.")
                i += 1  # Move on after a fatal error for this candidate
            
            finally:
                if self.page.is_closed():
                    print("   ! Browser has closed unexpectedly. Halting.")
                    break
                if i < total_candidates_in_section:
                    print(f"   ← Resetting to list view...")
                    await self.page.goto(section_url, wait_until="domcontentloaded", timeout=90000)
                    await asyncio.sleep(3)


    async def scrape_candidate_details(self, candidate_url, application_date):
        details = {'profile_url': candidate_url, 'application_date': application_date, 
            'job_role': self.job_role}
        
        profile_pane = self.page.locator('div.col-span-1.overflow-y-auto:has(button:has-text("Chat with"))')

        async def get_text(locator, timeout=8000):
            try: 
                await locator.wait_for(timeout=timeout)
                return await locator.inner_text()
            except PlaywrightTimeout: 
                return "N/A"

        await self.dismiss_popups()
        await asyncio.sleep(1)
        
        details['name'] = await get_text(profile_pane.locator('div.font-bold.text-2xl').first)
        
        try:
            phone_container = profile_pane.locator('div.flex.items-center.gap-2.mt-2:has(img[src*="IconPhoneFilled28"])')
            phone_number = "N/A"
            max_attempts = 3

            for attempt in range(1, max_attempts + 1):
                phone_span = phone_container.locator('span').first
                phone_text = await phone_span.text_content() or ""
                current_phone_value = phone_text.replace("Show phone", "").strip()

                if current_phone_value and '…' not in current_phone_value and len(current_phone_value) >= 9:
                    phone_number = current_phone_value
                    break

                show_phone_button = profile_pane.locator('span.cursor-pointer.text-jt-blue-500:has-text("Show phone")')
                if await show_phone_button.count() > 0:
                    try:
                        await show_phone_button.click(timeout=5000, force=True)
                        await asyncio.sleep(2)
                        await self.dismiss_popups()
                        await asyncio.sleep(1)

                        phone_text = await phone_span.text_content() or ""
                        phone_number = phone_text.replace("Show phone", "").strip()
                        
                        if phone_number and '…' not in phone_number and len(phone_number) >= 9:
                            break
                    except:
                        pass
                
                if attempt < max_attempts:
                    await asyncio.sleep(2)
                else:
                    phone_text = await phone_span.text_content() or ""
                    phone_number = phone_text.replace("Show phone", "").strip()
            
            details['phone'] = phone_number

        except Exception as e: 
            details['phone'] = "N/A"
        
        await self.dismiss_popups()
        
        details['email'] = await get_text(profile_pane.locator('a[href^="mailto:"]').first)
        details['location'] = await get_text(profile_pane.locator('div:has(img[src*="IconPinThinBlack20"]) > span').first)
        
        try:
            about_text_div = profile_pane.locator('hr.my-6 + div.px-4.break-word').first
            details['about'] = await get_text(about_text_div)
        except Exception:
            details['about'] = "N/A"

        try:
            certs_header = profile_pane.locator('div.font-bold.text-xl:has-text("Certificates")').first
            certs_block = certs_header.locator('xpath=./following-sibling::div[1]')
            details['certificates'] = await get_text(certs_block)
        except Exception:
            details['certificates'] = "N/A"
            
        try:
            exp_header = profile_pane.locator('div.font-bold.text-xl:has-text("Experience")').first
            experience_block = exp_header.locator('xpath=./following-sibling::div[1]')
            details['experience'] = await get_text(experience_block)
        except Exception:
            details['experience'] = "N/A"
            
        try:
            lang_header = profile_pane.locator('div.font-bold.text-xl:has-text("Languages")').first
            languages_block = lang_header.locator('xpath=./following-sibling::div[1]')
            details['languages'] = await get_text(languages_block)
        except Exception:
            details['languages'] = "N/A"

        details['chat_history'] = 'N/A'
        details['chat_summary'] = 'N/A'
        try:
            print("   → Attempting to scrape chat history...")
            
            await self.dismiss_popups()
            
            chat_button_selector = 'button:has-text("Chat with")'
            chat_button = profile_pane.locator(chat_button_selector).first

            if await chat_button.count() > 0:
                await chat_button.click()
                
                print("      → Navigating to messenger...")
                await self.page.wait_for_url(lambda url: '/messenger' in url, timeout=90000)
                await asyncio.sleep(3)
                
                await self.dismiss_popups()
                
                details['chat_history'] = await self.scrape_chat_history()
                
                # Generate summary using OpenAI
                details['chat_summary'] = self.generate_chat_summary(details['chat_history'])
            else:
                print("   ! Chat button not found.")

        except Exception as e:
            print(f"   ✗ Could not scrape chat history: {str(e).splitlines()[0]}")
            if '/messenger' in self.page.url:
                try:
                    await self.page.go_back(wait_until='domcontentloaded')
                except Exception as nav_e:
                    print(f"      ! Failed to navigate back from messenger: {nav_e}")

        return details

    def get_existing_profiles(self):
        """Fetch all existing profile URLs from Airtable to check for duplicates"""
        if not self.airtable_token or not self.airtable_base_id:
            return set()
            
        try:
            print("→ Checking for existing candidates in Airtable...")
            headers = { 'Authorization': f'Bearer {self.airtable_token}' }
            existing_urls = set()
            offset = None
            
            while True:
                params = { 'fields[]': 'Profile URL', 'pageSize': 100 }
                if offset: params['offset'] = offset
                
                response = requests.get(self.airtable_api_url, headers=headers, params=params, timeout=90)
                
                if response.status_code != 200:
                    return set()
                
                data = response.json()
                for record in data.get('records', []):
                    if profile_url := record.get('fields', {}).get('Profile URL', ''):
                        existing_urls.add(profile_url)
                
                offset = data.get('offset')
                if not offset: break
            
            print(f"   ✓ Found {len(existing_urls)} existing candidates in Airtable")
            return existing_urls
        except Exception as e:
            return set()

    def push_to_airtable(self):
        """Push only new candidate data to Airtable (skip duplicates)"""
        if not self.airtable_token or not self.airtable_base_id:
            print("⚠ Airtable credentials missing. Skipping Airtable update.")
            return []
            
        try:
            print("\n→ Pushing data to Airtable...")
            existing_urls = self.get_existing_profiles()
            new_candidates = [c for c in self.candidates if c.get('profile_url') not in existing_urls]
            
            if not new_candidates:
                print("   ! All candidates already exist in Airtable. Nothing to push.")
                return []
            
            print(f"   → Found {len(new_candidates)} new candidates to push (skipped {len(self.candidates) - len(new_candidates)} duplicates)")
            
            headers = { 'Authorization': f'Bearer {self.airtable_token}', 'Content-Type': 'application/json' }
            records = [
                {'fields': {
                    'Name': c.get('name', ''), 'Phone': c.get('phone', ''), 'Email': c.get('email', ''),
                    'Location': c.get('location', ''), 'About': c.get('about', ''), 'Experience': c.get('experience', ''),
                    'Languages': c.get('languages', ''), 'Certificates': c.get('certificates', ''),
                    'Profile URL': c.get('profile_url', ''), 'Application Date': c.get('application_date', ''),
                    'Role': c.get('job_role', ''), 'Chat History': c.get('chat_history', ''),
                    'Chat Summary': c.get('chat_summary', ''),
                    'Status': 'New', 'Notes': ''
                }} for c in new_candidates
            ]
            
            for i in range(0, len(records), 10):
                batch = records[i:i+10]
                response = requests.post(self.airtable_api_url, json={'records': batch}, headers=headers, timeout=90)
                if response.status_code != 200:
                    print(f"   ✗ Error pushing batch: {response.status_code} - {response.text}")

            print(f"✓ Successfully pushed {len(new_candidates)} new candidates to Airtable")
            return new_candidates
        except Exception as e:
            print(f"✗ Error pushing to Airtable: {e}")
            return []

    def send_to_n8n_webhook(self, new_candidates):
        """Send new candidates to n8n Cloud webhook"""
        if not self.n8n_webhook_url: return
            
        try:
            print("\n→ Sending data to n8n Cloud webhook...")
            payload = {
                'timestamp': datetime.now().isoformat(), 'job_id': self.job_id,
                'total_scraped': len(self.candidates), 'new_candidates_count': len(new_candidates),
                'new_candidates': new_candidates, 'status': 'success'
            }
            response = requests.post(self.n8n_webhook_url, json=payload, timeout=90)
            
            if response.status_code in [200, 201, 204]:
                print(f"✓ Successfully sent {len(new_candidates)} new candidates to n8n")
            else:
                print(f"⚠ Webhook returned status {response.status_code}: {response.text}")
        except Exception as e:
            print(f"✗ Error sending to n8n webhook: {e}")

    async def save_to_json(self, filename='candidates_detailed.json'):
        output = {
            'scraped_at': datetime.now().isoformat(), 'job_id': self.job_id,
            'total_candidates': len(self.candidates), 'candidates': self.candidates
        }
        with open(filename, 'w', encoding='utf-8') as f:
            json.dump(output, f, indent=4, ensure_ascii=False)
        print(f"✓ Data successfully saved to {filename}")

    async def export_to_csv(self, filename='candidates_detailed.csv'):
        if not self.candidates: return
        try:
            fieldnames = {k for c in self.candidates for k in c.keys()}
            with open(filename, 'w', newline='', encoding='utf-8') as f:
                writer = csv.DictWriter(f, fieldnames=sorted(list(fieldnames)))
                writer.writeheader()
                writer.writerows(self.candidates)
            print(f"✓ Data successfully exported to {filename}")
        except Exception as e:
            print(f"✗ An unexpected error occurred during CSV export: {e}")

    async def close(self):
        if self.browser: await self.browser.close()
        if self.playwright: await self.playwright.stop()
        print("✓ Browser closed.")

    async def run(self, headless=True):
        try:
            await self.initialize_browser(headless=headless)
            
            if not await self.load_session():
                if not await self.login_with_retry(max_attempts=3):
                    print("✗ Halting execution due to login failure.")
                    return
                await self.save_session()
            else:
                print("→ Session loaded, verifying login status...")
                await self.page.goto(self.base_url, wait_until='domcontentloaded')
                await asyncio.sleep(3)
                if '/auth/login' in self.page.url:
                    print("   Session expired, logging in again...")
                    if not await self.login_with_retry(max_attempts=3):
                        print("✗ Halting execution due to login failure.")
                        return
                    await self.save_session()
                else:
                    print("   ✓ Session still valid!")

            await self.scrape_job_role()

            print("\n→ Navigating to the main job page to begin...")
            main_job_url = f"{self.base_url}/jobs/{self.job_id}"
            await self.page.goto(main_job_url, wait_until='domcontentloaded', timeout=120000)
            
            applicants_link_selector = f'a[href*="/jobs/{self.job_id}/incoming"]'
            await self.page.wait_for_selector(applicants_link_selector, timeout=60000)
            await self.page.click(applicants_link_selector)
            
            await self.page.wait_for_selector('div.col-span-1.overflow-y-auto', timeout=60000)
            print("   ✓ Successfully navigated to applicants area.")

            for section in ['recommended', 'incoming']:
                if self.page.is_closed(): break
                await self.scrape_section(section)

            if not self.candidates:
                print("\n✗ Scraping finished, but no candidate data was extracted.")
                return

            await self.save_to_json()
            await self.export_to_csv()
            
            new_candidates = self.push_to_airtable()
            self.send_to_n8n_webhook(new_candidates)

            print("\n============================================")
            print("✓ SCRAPING COMPLETE")
            print(f"  Total unique candidates processed: {len(self.candidates)}")
            print(f"  New candidates added: {len(new_candidates)}")
            print("============================================\n")

        except Exception as e:
            print(f"\n✗ A fatal error occurred: {e}")
            if self.n8n_webhook_url:
                try:
                    error_payload = {'timestamp': datetime.now().isoformat(), 'status': 'error', 'error_message': str(e)}
                    requests.post(self.n8n_webhook_url, json=error_payload, timeout=45)
                except: pass
            import traceback
            traceback.print_exc()
        finally:
            await self.close()

async def main():
    scraper = JobTodayWebhookScraper()
    await scraper.run(headless=False)

if __name__ == "__main__":
    asyncio.run(main())