# Agent Layer: Parser + RAG-lite + Reporter

## Run (from repo root)
    pip install -r requirements.txt anthropic
    export ANTHROPIC_API_KEY=sk-ant-...      # optional; without it everything runs offline (regex parser + template report)
    uvicorn agent_layer.api:app --port 8001 --reload
    python -m pytest agent_layer -q

## Endpoints
- POST /parse     {"text": "2 spare bearings, Ramesh free Sunday"}  -> parsed resources
- POST /pipeline  {"text": "..."}  -> parse -> optimizer -> citations -> work order (ONE call for the UI)
                  optional "scenario": full {ml_output, resources} from the ML or optimizer side
- GET  /p3/health -> shows whether the LLM key is live

## Demo curl
    curl -s localhost:8001/pipeline -H 'Content-Type: application/json' -d '{"text":"No spare motor. Ramesh free Sunday"}'
