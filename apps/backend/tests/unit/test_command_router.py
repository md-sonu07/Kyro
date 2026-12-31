import pytest
from app.commands.router import command_router
from app.commands.intents import IntentType

def test_greeting_intent():
    parsed = command_router.parse_intent("hello kyro")
    assert parsed.intent_type == IntentType.GREETING
    assert parsed.direct_reply is not None

def test_open_app_intent():
    parsed = command_router.parse_intent("open chrome")
    assert parsed.intent_type == IntentType.OPEN_APP
    assert parsed.params["app_name"] == "chrome"

def test_search_web_intent():
    parsed = command_router.parse_intent("search for React Server Components")
    assert parsed.intent_type == IntentType.SEARCH_WEB
    assert parsed.params["query"] == "React Server Components"

def test_open_shortcut_url_intent():
    parsed = command_router.parse_intent("open youtube")
    assert parsed.intent_type == IntentType.OPEN_URL
    assert "youtube.com" in parsed.params["url"]

def test_system_command_intent():
    parsed = command_router.parse_intent("mute")
    assert parsed.intent_type == IntentType.SYSTEM_COMMAND
    assert parsed.action_name == "mute_volume"

@pytest.mark.asyncio
async def test_fast_execution_greeting():
    result = await command_router.execute("hey")
    assert result.success is True
    assert result.intent_type == IntentType.GREETING
    assert "Kyro" in result.text_response
    assert result.execution_time_ms < 50.0  # Must be fast (< 50ms)


@pytest.mark.asyncio
async def test_skip_ai_generation_avoids_llm_call():
    result = await command_router.execute(
        "explain quantum computing simply",
        skip_ai_generation=True,
    )
    assert result.success is True
    assert result.intent_type == IntentType.AI_QUERY
    assert result.stream_needed is True
    assert result.action_executed == "stream_required"
    assert result.text_response == ""


def test_punctuation_and_wake_word_prefixes():
    assert command_router.parse_intent("Hey.").intent_type == IntentType.GREETING
    assert command_router.parse_intent("Hey Kyro.").intent_type == IntentType.GREETING
    assert command_router.parse_intent("हे कायरो").intent_type == IntentType.GREETING

    open_chrome = command_router.parse_intent("Hey Kyro, open Chrome.")
    assert open_chrome.intent_type == IntentType.OPEN_APP
    assert open_chrome.params["app_name"] == "chrome"

    battery = command_router.parse_intent("Hey Kairo battery status.")
    assert battery.intent_type == IntentType.SYSTEM_COMMAND
    assert battery.action_name == "battery_status"


def test_natural_and_noisy_battery_phrasings():
    for phrase in [
        "what's the battery status",
        "Cairo words the battery status?",
        "how much battery is left",
        "check my battery percentage",
        "show battery level",
    ]:
        parsed = command_router.parse_intent(phrase)
        assert parsed.intent_type == IntentType.SYSTEM_COMMAND, f"Failed for: {phrase}"
        assert parsed.action_name == "battery_status", f"Failed for: {phrase}"

    # General knowledge questions about batteries must still route to AI_QUERY
    knowledge = command_router.parse_intent("how do lithium batteries work")
    assert knowledge.intent_type == IntentType.AI_QUERY
