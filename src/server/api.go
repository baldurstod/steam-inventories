package main

import (
	"encoding/gob"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"net/url"
	"runtime/debug"
	"time"

	"strconv"

	"github.com/gin-gonic/gin"
)

const UserAgent = "Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:161.0) Gecko/20100101 Firefox/161.0"

var _ = registerToken()

func registerToken() bool {
	gob.Register(map[string]any{})
	gob.Register(map[string]bool{})
	gob.Register(struct{}{})
	return true
}

type apiRequest struct {
	Action  string         `json:"action" binding:"required"`
	Version int            `json:"version" binding:"required"`
	Params  map[string]any `json:"params"`
}

func apiHandler(c *gin.Context) {
	var request apiRequest
	var err error

	defer func() {
		if err := recover(); err != nil {
			jsonError(c, CreateApiError(UnexpectedError))
			log.Println(err, string(debug.Stack()))
		}
	}()

	if err = c.ShouldBindJSON(&request); err != nil {
		logError(c, err)
		jsonError(c, errors.New("bad request"))
		return
	}

	var apiError apiError
	switch request.Action {
	case "get-users":
		apiError = apiGetUsers(c)
	case "get-inventory":
		apiError = apiGetInventory(c, request.Params)
	case "get-item-price":
		apiError = apiGetItemPrice(c, request.Params)
	default:
		jsonError(c, NotFoundError{})
		return
	}

	if apiError != nil {
		jsonError(c, apiError)
	}
}

func apiGetUsers(c *gin.Context) apiError {
	jsonSuccess(c, map[string]any{"users": config.Users})
	return nil
}

func apiGetInventory(c *gin.Context, params map[string]any) apiError {
	steamId64, ok := params["steam_id64"].(string)
	if !ok {
		return CreateApiError(InvalidParamSteamId)
	}

	appId, ok := params["app_id"].(float64)
	if !ok {
		return CreateApiError(InvalidParamAppId)
	}

	contextId, ok := params["context_id"].(float64)
	if !ok {
		return CreateApiError(InvalidParamContextId)
	}

	userAgent, ok := params["user_agent"].(string)
	if !ok {
		return CreateApiError(InvalidParamUserAgent)
	}

	cookie, ok := params["cookie"].(string)
	if !ok {
		return CreateApiError(InvalidParamCookie)
	}

	keepGoing := true
	startAsset := ""
	allAssets := []map[string]any{}
	allDescriptions := []map[string]any{}
	totalInventoryCount := 0
	for keepGoing {
		result, cached, err := getInventory(steamId64, int(appId), int(contextId), startAsset, userAgent, cookie)
		if err != nil {
			return CreateApiError(UnexpectedError)
		}

		success, ok := result["success"].(float64)
		if !ok || success != 1 {
			return CreateApiError(UnexpectedError)
		}

		count, ok := result["total_inventory_count"].(float64)
		if ok {
			totalInventoryCount = int(count)
		}

		startAsset, ok = result["last_assetid"].(string)
		if !ok {
			keepGoing = false
		}

		assets, ok := result["assets"].([]any)
		if !ok {
			keepGoing = false
		}
		for _, asset := range assets {
			allAssets = append(allAssets, asset.(map[string]any))
		}

		descriptions, ok := result["descriptions"].([]any)
		if !ok {
			keepGoing = false
		}
		for _, description := range descriptions {
			allDescriptions = append(allDescriptions, description.(map[string]any))
		}

		if keepGoing {
			if !cached {
				time.Sleep(5 * time.Second)
			}
		}
	}

	jsonSuccess(c, map[string]any{"assets": allAssets, "descriptions": allDescriptions, "total_inventory_count": totalInventoryCount})
	return nil
}

func getInventory(steamId64 string, appId int, contextId int, startAsset string, userAgent string, cookie string) (map[string]any, bool, error) {
	url := "https://steamcommunity.com/inventory/" + steamId64 + "/" + strconv.Itoa(int(appId)) + "/" + strconv.Itoa(int(contextId)) + "?l=english&count=2000"

	if startAsset != "" {
		url += "&start_assetid=" + startAsset
	}
	log.Println(url)

	keepGoing := true
	result := map[string]any{}
	var statusCode int
	var cached bool
	for keepGoing {
		var err error

		statusCode, result, cached, err = getCache(url, userAgent, cookie)
		if err != nil {
			return nil, cached, err
		}

		switch statusCode {
		case 429:
			time.Sleep(1 * time.Minute)
		case 500:
			time.Sleep(5 * time.Second)
		default:
			keepGoing = false

		}
	}

	return result, cached, nil
}

func apiGetItemPrice(c *gin.Context, params map[string]any) apiError {
	marketHashName, ok := params["market_hash_name"].(string)
	if !ok {
		return CreateApiError(InvalidParamMarketHashName)
	}

	appId, ok := params["app_id"].(float64)
	if !ok {
		return CreateApiError(InvalidParamAppId)
	}

	currency, ok := params["currency"].(float64)
	if !ok {
		return CreateApiError(InvalidParamContextId)
	}

	userAgent, ok := params["user_agent"].(string)
	if !ok {
		return CreateApiError(InvalidParamUserAgent)
	}

	cookie, ok := params["cookie"].(string)
	if !ok {
		return CreateApiError(InvalidParamCookie)
	}

	url := "https://steamcommunity.com/market/priceoverview/?currency=" + strconv.Itoa(int(currency)) + "&appid=" + strconv.Itoa(int(appId)) + "&market_hash_name=" + url.QueryEscape(marketHashName)

	log.Println(url)

	keepGoing := true
	result := map[string]any{}
	var statusCode int
	for keepGoing {
		var err error
		statusCode, result, _, err = getCache(url, userAgent, cookie)
		if err != nil {
			log.Println((err))
			return CreateApiError(UnexpectedError)
		}

		switch statusCode {
		case 429:
			time.Sleep(1 * time.Minute)
		case 500:
			time.Sleep(5 * time.Second)
		default:
			// Check steam api sucess
			success, ok := result["success"].(bool)
			if ok && success {
				keepGoing = false
			}
		}
	}

	jsonSuccess(c, result)
	return nil
}

type CachedResponse struct {
	statusCode int
	json       map[string]any
}

var cache = map[string]CachedResponse{}

func getCache(url string, userAgent string, cookie string) (int, map[string]any, bool, error) {
	if cachedResponse, found := cache[url]; found {
		return cachedResponse.statusCode, cachedResponse.json, true, nil
	}

	req, err := http.NewRequest("GET", url, nil)
	if err != nil {
		return 0, nil, false, CreateApiError(UnexpectedError)
	}

	if userAgent != "" {
		req.Header.Set("User-Agent", userAgent)
	} else {
		req.Header.Set("User-Agent", UserAgent)
	}

	if cookie != "" {
		req.Header.Set("Cookie", cookie)
	}

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		log.Println((err))
		return 0, nil, false, CreateApiError(UnexpectedError)
	}
	defer resp.Body.Close()

	if resp.StatusCode == 429 || resp.StatusCode == 500 {
		return resp.StatusCode, nil, false, nil
	}

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		log.Println(resp.StatusCode)
		return 0, nil, false, CreateApiError(UnexpectedError)
	}

	result := map[string]any{}
	err = json.NewDecoder(resp.Body).Decode(&result)
	if err != nil {
		log.Println((err))
		return 0, nil, false, CreateApiError(UnexpectedError)
	}

	cache[url] = CachedResponse{statusCode: resp.StatusCode, json: result}

	return resp.StatusCode, result, false, nil

}
