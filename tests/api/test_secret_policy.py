import pytest

from open_notebook.utils.secret_policy import classify_secret

SECRET_VARS = (
    "OPEN_NOTEBOOK_PASSWORD",
    "OPEN_NOTEBOOK_PASSWORD_FILE",
    "OPEN_NOTEBOOK_ENCRYPTION_KEY",
    "OPEN_NOTEBOOK_ENCRYPTION_KEY_FILE",
    "SURREAL_PASSWORD",
    "SURREAL_PASS",
)

GOOD = "q7Vx-2mPz9Lr4Tn8Kd3W"


@pytest.mark.parametrize(
    "value",
    [
        # .env.example
        "CHANGE_ME_TO_A_STRONG_PASSWORD",
        "CHANGE_ME_TO_A_LONG_RANDOM_SECRET",
        "CHANGE_ME_TO_A_LONG_RANDOM_DB_PASSWORD",
        # .env.hardened
        "⚠️_CAMBIAR_ESTO_contraseña_de_acceso",
        "⚠️_CAMBIAR_ESTO_cadena_aleatoria_de_32_caracteres_minimo",
        # examples/ and documentation
        "change-me-to-a-secret-string",
        "open-notebook-change-me",
        "your_secure_password",
        "your-secret-encryption-key",
        "your-strong-secret-key",
        "my-secret-passphrase",
        "my-secret",
        "MySecure2024!Research#Tool",
        "Notebook$Dev$2024$Strong!",
        "change-this-strong-password",
        "change-this-secret",
        "my-dev-secret-key",
        "secure_password",
    ],
)
def test_placeholders_are_detected(value):
    assert classify_secret(value) == "placeholder"


@pytest.mark.parametrize("value", ["root", "admin", "password123", "opennotebook", "Password"])
def test_weak_values_are_detected(value):
    assert classify_secret(value) == "weak"


def test_short_value_is_flagged():
    assert classify_secret("Ab3-xyz") == "short"


@pytest.mark.parametrize("value", [None, "", "   "])
def test_missing_value_is_not_classified(value):
    assert classify_secret(value) is None


@pytest.mark.parametrize("value", [GOOD, "kP9fV2qL7zXc4Rt1Wm8Yb6Na", "correct horse battery staple"])
def test_random_values_are_accepted(value):
    assert classify_secret(value) is None


@pytest.fixture
def clean_env(monkeypatch):
    for var in SECRET_VARS:
        monkeypatch.delenv(var, raising=False)
    return monkeypatch


@pytest.fixture
def warnings_logged():
    from loguru import logger

    lines: list[str] = []
    sink = logger.add(lambda message: lines.append(str(message)), level="WARNING")
    yield lines
    logger.remove(sink)


@pytest.mark.parametrize(
    "value", ["CHANGE_ME_TO_A_STRONG_PASSWORD", "your_secure_password", "admin", "Password123!"]
)
def test_public_passwords_are_refused(value):
    from api.auth import is_placeholder_secret

    assert is_placeholder_secret(value)


@pytest.mark.parametrize("value", [GOOD, "Ab3-xyz", "contraseña", "", None])
def test_other_passwords_are_not_refused(value):
    """Short passwords only warn: refusing them would lock out existing users."""
    from api.auth import is_placeholder_secret

    assert not is_placeholder_secret(value)


def test_placeholder_from_secret_file_is_refused(clean_env, tmp_path):
    from api.auth import is_placeholder_secret
    from open_notebook.utils.encryption import get_secret_from_env

    secret_file = tmp_path / "password"
    secret_file.write_text("your_secure_password\n")
    clean_env.setenv("OPEN_NOTEBOOK_PASSWORD_FILE", str(secret_file))
    assert is_placeholder_secret(get_secret_from_env("OPEN_NOTEBOOK_PASSWORD"))


@pytest.mark.parametrize("value", ["CHANGE_ME_TO_A_LONG_RANDOM_DB_PASSWORD", "root"])
def test_database_password_only_warns(clean_env, warnings_logged, value):
    """SurrealDB keeps its first root password, so this must never stop the API."""
    from api.main import _warn_about_secrets

    clean_env.setenv("OPEN_NOTEBOOK_PASSWORD", GOOD)
    clean_env.setenv("SURREAL_PASSWORD", value)
    _warn_about_secrets()
    assert any("SURREAL_PASSWORD" in line for line in warnings_logged)
    assert not any(value in line for line in warnings_logged if value != "root")


def test_short_secrets_warn_without_logging_the_value(clean_env, warnings_logged):
    from api.main import _warn_about_secrets

    clean_env.setenv("OPEN_NOTEBOOK_PASSWORD", "Ab3-xyz")
    _warn_about_secrets()
    assert any("OPEN_NOTEBOOK_PASSWORD" in line for line in warnings_logged)
    assert not any("Ab3-xyz" in line for line in warnings_logged)


def test_random_secrets_log_nothing(clean_env, warnings_logged):
    from api.main import _warn_about_secrets

    clean_env.setenv("OPEN_NOTEBOOK_PASSWORD", GOOD)
    clean_env.setenv("OPEN_NOTEBOOK_ENCRYPTION_KEY", "kP9fV2qL7zXc4Rt1Wm8Yb6Na")
    clean_env.setenv("SURREAL_PASSWORD", "Zr5-Hq2Lm8Tv3Xc7")
    _warn_about_secrets()
    assert not warnings_logged
