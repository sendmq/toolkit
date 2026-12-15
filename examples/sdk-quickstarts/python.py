import json
import os

from sendmq import Client


def main():
    client = Client(os.environ["SENDMQ_API_KEY"], os.getenv("SENDMQ_API_URL", "https://sendmq.com"))
    job = client.create_job({"url": os.environ["SENDMQ_TARGET_URL"]})
    result = client.get_job(job["id"])
    print(json.dumps({"job_id": result["id"], "status": result["status"]}))


if __name__ == "__main__":
    main()
