export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/") {
      return Response.json({
        name: "JERVIS V5",
        status: "online",
        version: "5.0.0",
        message: "JERVIS Backend is running."
      });
    }

    if (url.pathname === "/api/health") {
      return Response.json({
        status: "healthy",
        service: "jervis-v5-api"
      });
    }

    return Response.json({
      error: "Route not found"
    }, {
      status: 404
    });
  }
};
