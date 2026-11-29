import asyncio
import uuid

from httpx import ASGITransport, AsyncClient

from app.database import init_db
from app.main import app

DEV_USER_ID = "00000000-0000-0000-0000-000000000001"
HEADERS = {"Authorization": f"Bearer {DEV_USER_ID}"}


async def _create_application(client, company):
    response = await client.post(
        "/api/applications",
        json={"company": company, "position": "Backend Engineer", "status": "Applied"},
        headers=HEADERS,
    )
    assert response.status_code in (200, 201), response.text
    return response.json()


async def _add_contact(client, company, email, kind="hr"):
    response = await client.post(
        "/api/contacts",
        json={"company": company, "email": email, "kind": kind},
        headers=HEADERS,
    )
    assert response.status_code in (200, 201), response.text
    return response.json()


async def _steps_for(client, application_ids):
    steps = (await client.get("/api/outreach", headers=HEADERS)).json()
    return [step for step in steps if step["application_id"] in application_ids]


def test_moving_a_contact_releases_scheduled_steps_and_keeps_completed_history():
    async def _run():
        await init_db()
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            suffix = uuid.uuid4().hex[:6]
            origin, target = f"MoveFromCo {suffix}", f"MoveToCo {suffix}"

            origin_app = await _create_application(client, origin)
            await client.post(f"/api/outreach/plan/{origin_app['id']}", headers=HEADERS)
            saved = await client.post(
                "/api/outreach/contact",
                json={"application_id": origin_app["id"], "email": "Mover@Example.test"},
                headers=HEADERS,
            )
            assert saved.status_code == 200, saved.text
            contact_id = saved.json()["contact"]["id"]

            # One step was already sent to this person, so it is history from now on.
            before = await _steps_for(client, {origin_app["id"]})
            sent_step = before[0]
            marked = await client.post(
                f"/api/outreach/{sent_step['id']}/sent", headers=HEADERS
            )
            assert marked.status_code == 200, marked.text

            target_app = await _create_application(client, target)
            await client.post(f"/api/outreach/plan/{target_app['id']}", headers=HEADERS)

            moved = await client.post(
                f"/api/contacts/{contact_id}/move",
                json={"company": target},
                headers=HEADERS,
            )
            assert moved.status_code == 200, moved.text
            assert moved.json()["contact"]["company"] == target
            assert moved.json()["linked_steps"] == 3
            assert moved.json()["released_steps"] == 2
            assert moved.json()["fallback_email"] is None

            origin_steps = await _steps_for(client, {origin_app["id"]})
            assert len(origin_steps) == 3
            scheduled = [step for step in origin_steps if step["status"] == "scheduled"]
            assert len(scheduled) == 2
            assert all(step["contact_id"] is None for step in scheduled)
            assert all(step["contact_email"] is None for step in scheduled)
            historical = next(step for step in origin_steps if step["id"] == sent_step["id"])
            assert historical["status"] == "sent"
            assert historical["contact_id"] == contact_id
            assert historical["contact_email"] == "mover@example.test"

            target_steps = await _steps_for(client, {target_app["id"]})
            assert len(target_steps) == 3
            assert all(step["contact_email"] == "mover@example.test" for step in target_steps)

            origin_detail = (
                await client.get(f"/api/applications/{origin_app['id']}", headers=HEADERS)
            ).json()
            assert origin_detail["application"]["hr_email"] is None

            target_detail = (
                await client.get(f"/api/applications/{target_app['id']}", headers=HEADERS)
            ).json()
            assert target_detail["application"]["hr_email"] == "mover@example.test"

            same = await client.post(
                f"/api/contacts/{contact_id}/move",
                json={"company": target},
                headers=HEADERS,
            )
            assert same.status_code == 200
            assert same.json()["linked_steps"] == 0
            assert same.json()["released_steps"] == 0

            blank = await client.post(
                f"/api/contacts/{contact_id}/move",
                json={"company": "  "},
                headers=HEADERS,
            )
            assert blank.status_code == 400

            missing = await client.post(
                f"/api/contacts/{uuid.uuid4()}/move",
                json={"company": target},
                headers=HEADERS,
            )
            assert missing.status_code == 404

    asyncio.run(_run())


def test_only_scheduled_steps_move_to_the_old_companys_fallback():
    async def _run():
        await init_db()
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            suffix = uuid.uuid4().hex[:6]
            origin, target = f"FallbackCo {suffix}", f"FallbackTo {suffix}"

            origin_app = await _create_application(client, origin)
            await client.post(f"/api/outreach/plan/{origin_app['id']}", headers=HEADERS)
            await _add_contact(client, origin, "Backup@Example.test")

            saved = await client.post(
                "/api/outreach/contact",
                json={"application_id": origin_app["id"], "email": "wrong@example.test"},
                headers=HEADERS,
            )
            assert saved.status_code == 200, saved.text
            contact_id = saved.json()["contact"]["id"]

            before = await _steps_for(client, {origin_app["id"]})
            skipped_step = before[0]
            skipped = await client.post(
                f"/api/outreach/{skipped_step['id']}/skip", headers=HEADERS
            )
            assert skipped.status_code == 200, skipped.text

            target_app = await _create_application(client, target)
            await client.post(f"/api/outreach/plan/{target_app['id']}", headers=HEADERS)

            moved = await client.post(
                f"/api/contacts/{contact_id}/move",
                json={"company": target},
                headers=HEADERS,
            )
            assert moved.status_code == 200, moved.text
            assert moved.json()["released_steps"] == 2
            assert moved.json()["fallback_email"] == "backup@example.test"

            origin_steps = await _steps_for(client, {origin_app["id"]})
            scheduled = [step for step in origin_steps if step["status"] == "scheduled"]
            assert len(scheduled) == 2
            assert all(step["contact_email"] == "backup@example.test" for step in scheduled)
            historical = next(step for step in origin_steps if step["id"] == skipped_step["id"])
            assert historical["status"] == "skipped"
            assert historical["contact_id"] == contact_id
            assert historical["contact_email"] == "wrong@example.test"

            origin_detail = (
                await client.get(f"/api/applications/{origin_app['id']}", headers=HEADERS)
            ).json()
            assert origin_detail["application"]["hr_email"] == "backup@example.test"

            target_steps = await _steps_for(client, {target_app["id"]})
            assert all(step["contact_email"] == "wrong@example.test" for step in target_steps)

    asyncio.run(_run())
