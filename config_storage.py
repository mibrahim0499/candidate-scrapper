"""
Configuration storage module for JobToday Scraper
Handles secure storage and retrieval of user configurations
"""
import json
import os
from pathlib import Path
from typing import Dict, Optional
import base64

# Try to import cryptography, fallback to simple encoding if not available
try:
    from cryptography.fernet import Fernet
    CRYPTO_AVAILABLE = True
except ImportError:
    CRYPTO_AVAILABLE = False
    import hashlib

# Configuration file path - use /app/data in production, ./data in local dev
if os.path.exists('/app/data'):
    CONFIG_DIR = Path('/app/data')
else:
    CONFIG_DIR = Path('./data')
CONFIG_FILE = CONFIG_DIR / 'user_config.json'
KEY_FILE = CONFIG_DIR / '.encryption_key'

def get_encryption_key() -> bytes:
    """Get or create encryption key"""
    if not CRYPTO_AVAILABLE:
        # Use a simple hash-based key if cryptography not available
        key_file_str = str(KEY_FILE)
        key = hashlib.sha256(key_file_str.encode()).digest()[:32]
        return base64.urlsafe_b64encode(key)
    
    if KEY_FILE.exists():
        with open(KEY_FILE, 'rb') as f:
            return f.read()
    else:
        # Generate new key
        key = Fernet.generate_key()
        CONFIG_DIR.mkdir(parents=True, exist_ok=True)
        with open(KEY_FILE, 'wb') as f:
            f.write(key)
        try:
            os.chmod(KEY_FILE, 0o600)  # Restrict permissions
        except:
            pass  # Ignore on Windows
        return key

def encrypt_value(value: str, key: bytes) -> str:
    """Encrypt a string value"""
    if not value:
        return ""
    if CRYPTO_AVAILABLE:
        f = Fernet(key)
        encrypted = f.encrypt(value.encode())
        return base64.b64encode(encrypted).decode()
    else:
        # Simple base64 encoding if cryptography not available
        return base64.b64encode(value.encode()).decode()

def decrypt_value(encrypted_value: str, key: bytes) -> str:
    """Decrypt a string value"""
    if not encrypted_value:
        return ""
    try:
        if CRYPTO_AVAILABLE:
            f = Fernet(key)
            decoded = base64.b64decode(encrypted_value.encode())
            decrypted = f.decrypt(decoded)
            return decrypted.decode()
        else:
            # Simple base64 decoding if cryptography not available
            return base64.b64decode(encrypted_value.encode()).decode()
    except Exception:
        return ""

def save_config(config: Dict) -> bool:
    """Save configuration to file with encryption for sensitive fields"""
    try:
        CONFIG_DIR.mkdir(parents=True, exist_ok=True)
        key = get_encryption_key()
        
        # Encrypt sensitive fields
        encrypted_config = config.copy()
        sensitive_fields = ['password', 'airtablePat', 'openaiApiKey']
        
        for field in sensitive_fields:
            if field in encrypted_config and encrypted_config[field]:
                encrypted_config[field] = encrypt_value(encrypted_config[field], key)
        
        # Save to file
        with open(CONFIG_FILE, 'w') as f:
            json.dump(encrypted_config, f, indent=2)
        
        try:
            os.chmod(CONFIG_FILE, 0o600)  # Restrict permissions
        except:
            pass  # Ignore on Windows
        return True
    except Exception as e:
        print(f"Error saving config: {e}")
        return False

def load_config() -> Optional[Dict]:
    """Load configuration from file and decrypt sensitive fields"""
    try:
        if not CONFIG_FILE.exists():
            return None
        
        with open(CONFIG_FILE, 'r') as f:
            encrypted_config = json.load(f)
        
        key = get_encryption_key()
        
        # Decrypt sensitive fields
        config = encrypted_config.copy()
        sensitive_fields = ['password', 'airtablePat', 'openaiApiKey']
        
        for field in sensitive_fields:
            if field in config and config[field]:
                config[field] = decrypt_value(config[field], key)
        
        return config
    except Exception as e:
        print(f"Error loading config: {e}")
        return None

def get_config_value(key: str, default=None):
    """Get a specific configuration value"""
    config = load_config()
    if config:
        return config.get(key, default)
    return default

def clear_config() -> bool:
    """Clear stored configuration"""
    try:
        if CONFIG_FILE.exists():
            CONFIG_FILE.unlink()
        return True
    except Exception as e:
        print(f"Error clearing config: {e}")
        return False

