package api

import (
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
)

type Response struct {
	Code      int    `json:"code"`
	Message   string `json:"message"`
	RequestID string `json:"request_id"`
	Data      any    `json:"data,omitempty"`
}

func reqID(c *gin.Context) string {
	if v, ok := c.Get("request_id"); ok {
		if s, ok2 := v.(string); ok2 && s != "" {
			return s
		}
	}
	id := "req_" + strings.ReplaceAll(uuid.NewString(), "-", "")[:12]
	c.Set("request_id", id)
	return id
}

func OK(c *gin.Context, data any) {
	c.JSON(http.StatusOK, Response{
		Code:      0,
		Message:   "ok",
		RequestID: reqID(c),
		Data:      data,
	})
}

func Err(c *gin.Context, httpStatus int, bizCode int, msg string) {
	c.JSON(httpStatus, Response{
		Code:      bizCode,
		Message:   msg,
		RequestID: reqID(c),
	})
}

func isHTTPSRequest(c *gin.Context) bool {
	if c.Request.TLS != nil {
		return true
	}
	return strings.EqualFold(strings.TrimSpace(c.GetHeader("X-Forwarded-Proto")), "https")
}
