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


def test_composer_email_saves_company_contact_and_links_steps():
    async def _run():
        await init_db()
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            company = f"ContactLinkCo {uuid.uuid4().hex[:6]}"
            application = await _create_application(client, company)

            plan = await client.post(f"/api/outreach/plan/{application['id']}", headers=HEADERS)
            assert plan.status_code == 200, plan.text
            assert len(plan.json()) == 3

            steps = (await client.get("/api/outreach", headers=HEADERS)).json()
            mine = [step for step in steps if step["application_id"] == application["id"]]
            assert mine and all(not step["contact_email"] for step in mine)

            saved = await client.post(
                "/api/outreach/contact",
                json={
                    "application_id": application["id"],
                    "email": "Talent@ContactLinkCo.test",
                    "outreach_id": mine[0]["id"],
                },
                headers=HEADERS,
            )
            assert saved.status_code == 200, saved.text
            payload = saved.json()
            assert payload["contact"]["email"] == "talent@contactlinkco.test"
            assert payload["linked_steps"] == 3
            assert payload["step"]["contact_email"] == "talent@contactlinkco.test"

            detail = (await client.get(f"/api/applications/{application['id']}", headers=HEADERS)).json()
            assert detail["application"]["hr_email"] == "talent@contactlinkco.test"

            refreshed = (await client.get("/api/outreach", headers=HEADERS)).json()
            assert all(
                step["contact_email"] == "talent@contactlinkco.test"
                for step in refreshed
                if step["application_id"] == application["id"]
            )

            preview = await client.post(
                "/api/outreach/preview",
                json={"application_id": application["id"], "kind": "follow_up"},
                headers=HEADERS,
            )
            assert preview.status_code == 200, preview.text
            assert preview.json()["contact_email"] == "talent@contactlinkco.test"
            assert preview.json()["recipient_email"] == "talent@contactlinkco.test"

            # A brand-new application at the same company reuses the saved address.
            second = await _create_application(client, company)
            await client.post(f"/api/outreach/plan/{second['id']}", headers=HEADERS)
            refreshed = (await client.get("/api/outreach", headers=HEADERS)).json()
            second_steps = [
                step for step in refreshed
                if step["application_id"] == second["id"] and step["status"] == "scheduled"
            ]
            assert second_steps and all(
                step["contact_email"] == "talent@contactlinkco.test" for step in second_steps
            )

            # Editing and deleting the saved contact keeps every copy of the address in sync.
            contact_id = payload["contact"]["id"]
            edited = await client.patch(
                f"/api/contacts/{contact_id}",
                json={"email": "hiring@contactlinkco.test", "kind": "recruiter"},
                headers=HEADERS,
            )
            assert edited.status_code == 200, edited.text
            assert edited.json()["email"] == "hiring@contactlinkco.test"

            detail = (await client.get(f"/api/applications/{application['id']}", headers=HEADERS)).json()
            assert detail["application"]["hr_email"] == "hiring@contactlinkco.test"
            linked_steps = [
                step for step in (await client.get("/api/outreach", headers=HEADERS)).json()
                if step["application_id"] == application["id"]
            ]
            assert linked_steps and all(
                step["contact_email"] == "hiring@contactlinkco.test" for step in linked_steps
            )

            cleared = await client.patch(
                f"/api/contacts/{contact_id}",
                json={"name": "  "},
                headers=HEADERS,
            )
            assert cleared.status_code == 200
            assert cleared.json()["name"] is None

            moved = await client.patch(
                f"/api/contacts/{contact_id}",
                json={"company": "Somewhere Else"},
                headers=HEADERS,
            )
            assert moved.status_code == 400
            still_there = (await client.get("/api/contacts", headers=HEADERS)).json()
            assert [c["company"] for c in still_there if c["id"] == contact_id] == [company]

            removed = await client.delete(f"/api/contacts/{contact_id}", headers=HEADERS)
            assert removed.status_code == 200, removed.text
            detail = (await client.get(f"/api/applications/{application['id']}", headers=HEADERS)).json()
            assert detail["application"]["hr_email"] is None
            unlinked_steps = [
                step for step in (await client.get("/api/outreach", headers=HEADERS)).json()
                if step["application_id"] == application["id"]
            ]
            assert unlinked_steps and all(step["contact_email"] is None for step in unlinked_steps)

            bad = await client.post(
                "/api/outreach/contact",
                json={"application_id": application["id"], "email": "not-an-email"},
                headers=HEADERS,
            )
            assert bad.status_code == 400

            missing = await client.post(
                "/api/outreach/contact",
                json={"application_id": str(uuid.uuid4()), "email": "someone@example.com"},
                headers=HEADERS,
            )
            assert missing.status_code == 404

    asyncio.run(_run())
